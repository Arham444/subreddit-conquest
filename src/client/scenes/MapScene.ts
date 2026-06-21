import Phaser from 'phaser';
import { bridge, populateLeaderboards } from '../game.js';
import { hexCenter, hexCorners, pixelToTileId, ownerColor, COLS, ROWS } from '../utils/hexGrid.js';
import { TileState } from '../../shared/api.js';

const HEX_SIZE = 28;       // radius in pixels
const GRID_ORIGIN_X = 40;  // left padding
const GRID_ORIGIN_Y = 40;  // top padding

export class MapScene extends Phaser.Scene {
  private tiles: TileState[] = [];
  private tileGraphics!: Phaser.GameObjects.Graphics;
  private highlightGraphics!: Phaser.GameObjects.Graphics;
  private selectedTileId: number = -1;
  private isDragging = false;
  private dragStart = { x: 0, y: 0, camX: 0, camY: 0 };

  constructor() {
    super({ key: 'MapScene' });
  }

  init(data: { tiles: TileState[] }) {
    this.tiles = data.tiles;
  }

  create() {
    // ── Graphics layers ──────────────────────────────────────────────────────
    this.tileGraphics = this.add.graphics();
    this.highlightGraphics = this.add.graphics();

    this.drawAllTiles();

    // ── Camera (pan + zoom) ──────────────────────────────────────────────────
    const totalW = COLS * HEX_SIZE * Math.sqrt(3);
    const totalH = ROWS * HEX_SIZE * 1.5;
    
    this.cameras.main.setBounds(-200, -200, totalW + 400, totalH + 400);
    this.cameras.main.setZoom(1);
    this.cameras.main.centerOn(totalW / 2, totalH / 2);

    // Touch/mouse pan
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.isDragging = false;
      this.dragStart = {
        x: p.x,
        y: p.y,
        camX: this.cameras.main.scrollX,
        camY: this.cameras.main.scrollY,
      };
    });

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!p.isDown) return;
      const dx = p.x - this.dragStart.x;
      const dy = p.y - this.dragStart.y;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        this.isDragging = true;
      }
      if (this.isDragging) {
        this.cameras.main.scrollX = this.dragStart.camX - dx / this.cameras.main.zoom;
        this.cameras.main.scrollY = this.dragStart.camY - dy / this.cameras.main.zoom;
      }
    });

    // Zoom via scroll wheel
    this.input.on('wheel', (_p: any, _go: any, _dx: number, dy: number) => {
      const zoom = Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.001, 0.4, 2.5);
      this.cameras.main.setZoom(zoom);
    });

    // Tap to select tile
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.isDragging) return;
      const worldX = this.cameras.main.scrollX + p.x / this.cameras.main.zoom;
      const worldY = this.cameras.main.scrollY + p.y / this.cameras.main.zoom;
      const id = pixelToTileId(worldX, worldY, HEX_SIZE, GRID_ORIGIN_X, GRID_ORIGIN_Y);
      if (id >= 0) {
        this.selectTile(id);
      }
    });

    // ── Realtime tile updates from server (other players' actions) ───────────
    bridge.addEventListener('TILE_UPDATE', (e: Event) => {
      const updated = (e as CustomEvent).detail as TileState;
      
      const oldTile = this.tiles[updated.id];
      const ownerFlipped = oldTile && oldTile.owner !== updated.owner;
      
      this.tiles[updated.id] = updated;
      this.redrawTile(updated.id);

      if (ownerFlipped) {
        this.playFlipAnimation(updated.id, ownerColor(updated.owner));
        
        // Refresh HTML leaderboard list on flips
        void (async () => {
          try {
            const state = await bridge.getMapState();
            populateLeaderboards(state.leaderboard, state.topContributors);
          } catch (err) {
            console.error('Error auto-updating rankings:', err);
          }
        })();
      }

      // If the currently selected tile gets updated by someone else, notify the HUD
      if (this.selectedTileId === updated.id) {
        this.scene.get('HUDScene').events.emit('tile-selected', updated);
      }
    });

    // ── HUD Actions ──────────────────────────────────────────────────────────
    this.events.on('action-attack', async () => {
      if (this.selectedTileId < 0) return;

      try {
        const result = await bridge.attack(this.selectedTileId);
        if (!result.success) {
          this.scene.get('HUDScene').events.emit('show-toast', result.error);
          return;
        }

        if (result.tile) {
          this.tiles[result.tile.id] = result.tile;
          this.redrawTile(result.tile.id);
          
          if (result.flipped) {
            this.playFlipAnimation(result.tile.id, ownerColor(result.tile.owner));
            
            // Refresh HTML leaderboard list
            try {
              const state = await bridge.getMapState();
              populateLeaderboards(state.leaderboard, state.topContributors);
            } catch (err) {
              console.error('Error auto-updating rankings:', err);
            }
          }

          // Spend AP in HUD and re-select to refresh metadata
          this.scene.get('HUDScene').events.emit('ap-spent', result.ap);
          this.selectTile(result.tile.id);
        }
      } catch (err) {
        console.error('Attack error:', err);
        this.scene.get('HUDScene').events.emit('show-toast', 'Connection error.');
      }
    });

    this.events.on('action-defend', async () => {
      if (this.selectedTileId < 0) return;

      try {
        const result = await bridge.defend(this.selectedTileId);
        if (!result.success) {
          this.scene.get('HUDScene').events.emit('show-toast', result.error);
          return;
        }

        if (result.tile) {
          this.tiles[result.tile.id] = result.tile;
          this.redrawTile(result.tile.id);

          this.scene.get('HUDScene').events.emit('ap-spent', result.ap);
          this.selectTile(result.tile.id);
        }
      } catch (err) {
        console.error('Defend error:', err);
        this.scene.get('HUDScene').events.emit('show-toast', 'Connection error.');
      }
    });
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  private drawAllTiles() {
    this.tileGraphics.clear();
    for (const tile of this.tiles) {
      this.drawTile(tile);
    }
  }

  private drawTile(tile: TileState) {
    const { x, y } = hexCenter(tile.id, HEX_SIZE, GRID_ORIGIN_X, GRID_ORIGIN_Y);
    const corners = hexCorners(x, y, HEX_SIZE - 2);
    const color = ownerColor(tile.owner);

    // Draw solid filled hexagon
    this.tileGraphics.fillStyle(color, 1);
    this.tileGraphics.fillPoints(
      corners.reduce<Phaser.Math.Vector2[]>((acc, _, i, arr) => {
        if (i % 2 === 0) acc.push(new Phaser.Math.Vector2(arr[i], arr[i + 1]));
        return acc;
      }, []),
      true
    );

    // Subtle dark border
    this.tileGraphics.lineStyle(1, 0x0a0a16, 0.5);
    this.tileGraphics.strokePoints(
      corners.reduce<Phaser.Math.Vector2[]>((acc, _, i, arr) => {
        if (i % 2 === 0) acc.push(new Phaser.Math.Vector2(arr[i], arr[i + 1]));
        return acc;
      }, []),
      true
    );

    // Shield (defend) indicators: clean white dots
    if (tile.shields > 0) {
      this.tileGraphics.fillStyle(0xffffff, 0.85);
      const dots = Math.min(tile.shields, 3);
      const startX = x - (dots - 1) * 4;
      for (let s = 0; s < dots; s++) {
        this.tileGraphics.fillCircle(startX + s * 8, y + HEX_SIZE * 0.45, 2.5);
      }
    }

    // Attack pressure indicator: glowing red outer ring
    if (tile.attacks > 0) {
      const alpha = Math.min(0.1 + (tile.attacks / tile.hp) * 0.8, 0.9);
      this.tileGraphics.lineStyle(2, 0xef4444, alpha);
      this.tileGraphics.strokeCircle(x, y, HEX_SIZE * 0.75);
    }
  }

  private redrawTile(_id: number) {
    this.drawAllTiles();
    if (this.selectedTileId >= 0) {
      this.drawHighlight(this.selectedTileId);
    }
  }

  private selectTile(id: number) {
    this.selectedTileId = id;
    this.drawHighlight(id);

    // Notify HUD of selection
    this.scene.get('HUDScene').events.emit('tile-selected', this.tiles[id]);
  }

  private drawHighlight(id: number) {
    this.highlightGraphics.clear();
    const { x, y } = hexCenter(id, HEX_SIZE, GRID_ORIGIN_X, GRID_ORIGIN_Y);
    this.highlightGraphics.lineStyle(3, 0xfbbf24, 0.95); // Glowing amber border
    this.highlightGraphics.strokeCircle(x, y, HEX_SIZE * 0.88);
  }

  // ── Capture Ripple Animation ───────────────────────────────────────────────

  private playFlipAnimation(tileId: number, newColor: number) {
    const { x, y } = hexCenter(tileId, HEX_SIZE, GRID_ORIGIN_X, GRID_ORIGIN_Y);
    
    // Create flash graphic
    const flash = this.add.graphics();
    flash.fillStyle(newColor, 0.7);
    flash.fillCircle(x, y, HEX_SIZE);

    // Ripple zoom tween
    this.tweens.add({
      targets: flash,
      alpha: 0,
      scaleX: 2.8,
      scaleY: 2.8,
      duration: 650,
      ease: 'Cubic.Out',
      onComplete: () => flash.destroy(),
    });
  }
}

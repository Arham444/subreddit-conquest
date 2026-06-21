import Phaser from 'phaser';

interface TileState {
  id: number;
  owner: string | null;
  hp: number;
  shields: number;
  attacks: number;
}

const PANEL_HEIGHT = 100;
const BTN_W = 120;
const BTN_H = 38;

export class HUDScene extends Phaser.Scene {
  private ap: number = 0;
  private faction: string | null = null;

  private apText!: Phaser.GameObjects.Text;
  private tileInfoText!: Phaser.GameObjects.Text;
  private toastText!: Phaser.GameObjects.Text;
  private toastTween?: Phaser.Tweens.Tween;
  
  private panelGraphics!: Phaser.GameObjects.Graphics;
  private attackBtn!: Phaser.GameObjects.Container;
  private defendBtn!: Phaser.GameObjects.Container;

  constructor() {
    super({ key: 'HUDScene' });
  }

  init(data: { ap: number; faction: string | null }) {
    this.ap = data.ap;
    this.faction = data.faction;
  }

  create() {
    const { width, height } = this.scale;

    // ── Bottom panel background ──────────────────────────────────────────────
    this.panelGraphics = this.add.graphics();
    this.panelGraphics.setDepth(10);

    // ── AP & Faction display ─────────────────────────────────────────────────
    this.apText = this.add.text(18, height - PANEL_HEIGHT + 15, this.apLabel(), {
      fontSize: '14px',
      color: this.ap > 0 ? '#34d399' : '#f87171',
      fontFamily: 'monospace',
      fontStyle: 'bold',
    }).setDepth(11);

    // ── Tile info ────────────────────────────────────────────────────────────
    this.tileInfoText = this.add.text(18, height - PANEL_HEIGHT + 42, 'Select a hex to deploy actions', {
      fontSize: '12px',
      color: '#94a3b8',
      fontFamily: 'monospace',
    }).setDepth(11);

    // ── Attack button ────────────────────────────────────────────────────────
    this.attackBtn = this.makeButton(
      width / 2 - BTN_W - 10,
      height - PANEL_HEIGHT + (PANEL_HEIGHT - BTN_H) / 2,
      '⚔️ Attack',
      0xdc2626, // Red
      () => {
        const mapScene = this.scene.get('MapScene');
        mapScene.events.emit('action-attack');
      }
    );

    // ── Defend button ────────────────────────────────────────────────────────
    this.defendBtn = this.makeButton(
      width / 2 + 10,
      height - PANEL_HEIGHT + (PANEL_HEIGHT - BTN_H) / 2,
      '🛡️ Defend',
      0x2563eb, // Blue
      () => {
        const mapScene = this.scene.get('MapScene');
        mapScene.events.emit('action-defend');
      }
    );

    // ── Toast overlay ────────────────────────────────────────────────────────
    this.toastText = this.add.text(width / 2, height - PANEL_HEIGHT - 20, '', {
      fontSize: '13px',
      color: '#fef3c7',
      backgroundColor: '#78350f',
      padding: { x: 12, y: 8 },
      fontFamily: 'monospace',
    }).setOrigin(0.5, 1).setAlpha(0).setDepth(20);

    // Initial positioning setup
    this.updateLayout(width, height);

    // ── Events ───────────────────────────────────────────────────────────────
    this.events.on('tile-selected', (tile: TileState) => {
      this.tileInfoText.setText(this.tileLabel(tile));
    });

    this.events.on('ap-spent', (newAp?: number) => {
      if (newAp !== undefined) {
        this.ap = newAp;
      } else {
        this.ap = Math.max(0, this.ap - 1);
      }
      this.apText.setText(this.apLabel());
      this.apText.setColor(this.ap > 0 ? '#34d399' : '#f87171');
    });

    this.events.on('faction-joined', (faction: string, ap: number) => {
      this.faction = faction;
      this.ap = ap;
      this.apText.setText(this.apLabel());
      this.apText.setColor(this.ap > 0 ? '#34d399' : '#f87171');
    });

    this.events.on('show-toast', (msg: string) => {
      this.showToast(msg);
    });

    // Resize handling
    this.scale.on('resize', this.onResize, this);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private apLabel(): string {
    const factionStr = this.faction ? ` [${this.faction}]` : ' [No Faction]';
    return this.ap > 0
      ? `⚡ ${this.ap} Action Point available${factionStr}`
      : `⏳ No AP left today${factionStr}`;
  }

  private tileLabel(tile: TileState): string {
    const owner = tile.owner ? tile.owner : 'Neutral';
    const defends = tile.shields;
    const attacks = tile.attacks;
    const hp = tile.hp;

    // Calculate effective defense left
    const defenseLeft = hp + defends - attacks;

    return `Hex #${tile.id} · Controlled by: ${owner}\nHP: ${hp} · Shields: ${defends} · Attacks: ${attacks} (Eff. Def: ${defenseLeft})`;
  }

  private makeButton(
    x: number, y: number,
    label: string,
    color: number,
    onClick: () => void
  ): Phaser.GameObjects.Container {
    const bg = this.add.graphics();
    bg.fillStyle(color, 1);
    bg.fillRoundedRect(0, 0, BTN_W, BTN_H, 6);

    const text = this.add.text(BTN_W / 2, BTN_H / 2, label, {
      fontSize: '13px',
      color: '#ffffff',
      fontFamily: 'monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    const container = this.add.container(x, y, [bg, text]);
    container.setSize(BTN_W, BTN_H);
    container.setInteractive({ useHandCursor: true });
    container.setDepth(11);

    container.on('pointerover', () => { 
      bg.clear(); 
      bg.fillStyle(color, 0.85); 
      bg.fillRoundedRect(0, 0, BTN_W, BTN_H, 6); 
    });
    
    container.on('pointerout',  () => { 
      bg.clear(); 
      bg.fillStyle(color, 1);   
      bg.fillRoundedRect(0, 0, BTN_W, BTN_H, 6); 
    });
    
    container.on('pointerdown', () => { 
      bg.clear(); 
      bg.fillStyle(color, 0.7); 
      bg.fillRoundedRect(0, 0, BTN_W, BTN_H, 6); 
    });
    
    container.on('pointerup',   () => { 
      bg.clear(); 
      bg.fillStyle(color, 1);   
      bg.fillRoundedRect(0, 0, BTN_W, BTN_H, 6); 
      onClick(); 
    });

    return container;
  }

  private showToast(msg: string) {
    this.toastText.setText(msg).setAlpha(1);
    if (this.toastTween) this.toastTween.stop();
    this.toastTween = this.tweens.add({
      targets: this.toastText,
      alpha: 0,
      delay: 2400,
      duration: 350,
    });
  }

  private updateLayout(width: number, height: number) {
    // Redraw bottom bar background graphic to match new screen dimensions
    this.panelGraphics.clear();
    this.panelGraphics.fillStyle(0x0a0a16, 0.95);
    this.panelGraphics.fillRect(0, height - PANEL_HEIGHT, width, PANEL_HEIGHT);
    this.panelGraphics.lineStyle(1, 0x1d1d42, 0.8);
    this.panelGraphics.lineBetween(0, height - PANEL_HEIGHT, width, height - PANEL_HEIGHT);

    // Reposition text UI labels
    this.apText.setPosition(18, height - PANEL_HEIGHT + 15);
    this.tileInfoText.setPosition(18, height - PANEL_HEIGHT + 42);

    // Reposition action buttons
    this.attackBtn.setPosition(width / 2 - BTN_W - 10, height - PANEL_HEIGHT + (PANEL_HEIGHT - BTN_H) / 2);
    this.defendBtn.setPosition(width / 2 + 10, height - PANEL_HEIGHT + (PANEL_HEIGHT - BTN_H) / 2);

    // Reposition floating Toast
    this.toastText.setPosition(width / 2, height - PANEL_HEIGHT - 20);
  }

  private onResize(gameSize: Phaser.Structs.Size) {
    const { width, height } = gameSize;
    this.updateLayout(width, height);
  }
}

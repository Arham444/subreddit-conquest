import Phaser from 'phaser';
import { bridge, checkFactionRegistration, populateLeaderboards } from '../game.js';

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: 'BootScene' });
  }

  preload() {
    // We render the game board procedurally via Phaser graphics
    // but we can show a clean progress loader bar
    const bar = this.add.graphics();
    this.load.on('progress', (value: number) => {
      bar.clear();
      bar.fillStyle(0x4a9eff, 1);
      bar.fillRect(
        this.scale.width / 2 - 200,
        this.scale.height / 2 - 10,
        400 * value,
        20
      );
    });

    this.load.on('complete', () => bar.destroy());
  }

  async create() {
    // Connect to real-time subscription channel
    void bridge.subscribeRealtime();

    // Show loading text
    const loadingText = this.add.text(
      this.scale.width / 2,
      this.scale.height / 2 + 30,
      'Connecting to Reddit war map...',
      { fontSize: '16px', color: '#94a3b8', fontFamily: 'monospace' }
    ).setOrigin(0.5);

    try {
      // Direct REST fetch to avoid message routing lag
      const state = await bridge.getMapState();

      loadingText.destroy();

      // Trigger HTML Overlay animations and values
      checkFactionRegistration(state.faction);
      populateLeaderboards(state.leaderboard, state.topContributors);

      // Launch Map and HUD scenes
      this.scene.start('MapScene', state);
      this.scene.launch('HUDScene', state);
    } catch (error) {
      console.error('Failed to load Subreddit Conquest:', error);
      loadingText.setText('Error loading game state. Please refresh the page.');
      loadingText.setColor('#ef4444');
    }
  }
}

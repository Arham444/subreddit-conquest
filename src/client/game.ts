import Phaser from 'phaser';
import { connectRealtime } from '@devvit/web/client';
import { BootScene } from './scenes/BootScene.js';
import { MapScene } from './scenes/MapScene.js';
import { HUDScene } from './scenes/HUDScene.js';
import { ActionResponse, MapStateResponse, JoinFactionResponse } from '../shared/api.js';
import { ownerColor } from './utils/hexGrid.js';

// ── Devvit Hono + Realtime Bridge ─────────────────────────────────────────────
class GameBridge extends EventTarget {
  private realtimeConnected = false;

  async getMapState(): Promise<MapStateResponse> {
    const res = await fetch('/api/init');
    if (!res.ok) {
      throw new Error(`Failed to fetch map state: ${res.statusText}`);
    }
    return await res.json() as MapStateResponse;
  }

  async attack(tileId: number): Promise<ActionResponse> {
    const res = await fetch('/api/attack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tileId }),
    });
    if (!res.ok) {
      throw new Error(`Attack action failed: ${res.statusText}`);
    }
    return await res.json() as ActionResponse;
  }

  async defend(tileId: number): Promise<ActionResponse> {
    const res = await fetch('/api/defend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tileId }),
    });
    if (!res.ok) {
      throw new Error(`Defend action failed: ${res.statusText}`);
    }
    return await res.json() as ActionResponse;
  }

  async joinFaction(faction: string): Promise<JoinFactionResponse> {
    const res = await fetch('/api/join-faction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ faction }),
    });
    if (!res.ok) {
      throw new Error(`Join faction failed: ${res.statusText}`);
    }
    return await res.json() as JoinFactionResponse;
  }

  async subscribeRealtime() {
    if (this.realtimeConnected) return;
    try {
      await connectRealtime({
        channel: 'tile-update',
        onMessage: (data) => {
          this.dispatchEvent(new CustomEvent('TILE_UPDATE', { detail: data }));
        },
        onConnect: (channel) => {
          console.log(`[realtime] Connected to channel: ${channel}`);
          this.realtimeConnected = true;
        },
        onDisconnect: (channel) => {
          console.log(`[realtime] Disconnected from channel: ${channel}`);
          this.realtimeConnected = false;
        },
      });
    } catch (e) {
      console.error('[realtime] Subscription error:', e);
    }
  }
}

export const bridge = new GameBridge();

// ── DOM UI Helpers ────────────────────────────────────────────────────────────

export function checkFactionRegistration(faction: string | null) {
  if (!faction) {
    document.getElementById('faction-modal')!.classList.add('open');
  }
}

export function populateLeaderboards(
  leaderboard: { faction: string; score: number }[],
  topContributors: { username: string; score: number }[]
) {
  const factionsList = document.getElementById('factions-list')!;
  const contributorsList = document.getElementById('contributors-list')!;
  
  // Factions List (Subreddits ranking)
  factionsList.innerHTML = '';
  if (leaderboard.length === 0) {
    factionsList.innerHTML = '<div style="font-size: 13px; color: #64748b;">No conquests yet.</div>';
  } else {
    leaderboard.forEach((f, idx) => {
      const item = document.createElement('div');
      item.className = 'leaderboard-item';
      
      const badgeClass = idx === 0 ? 'gold' : idx === 1 ? 'silver' : idx === 2 ? 'bronze' : '';
      const dotColor = ownerColor(f.faction).toString(16).padStart(6, '0');
      
      item.innerHTML = `
        <div class="faction-rank-info">
          <span class="rank-badge ${badgeClass}">${idx + 1}</span>
          <span class="faction-color-dot" style="background-color: #${dotColor}"></span>
          <span style="font-weight: 600; color: #f1f5f9;">${f.faction}</span>
        </div>
        <span class="score-badge">${f.score} hexes</span>
      `;
      factionsList.appendChild(item);
    });
  }

  // Contributors List (Users ranking)
  contributorsList.innerHTML = '';
  if (topContributors.length === 0) {
    contributorsList.innerHTML = '<div style="font-size: 13px; color: #64748b;">No contributions yet.</div>';
  } else {
    topContributors.forEach((c, idx) => {
      const item = document.createElement('div');
      item.className = 'leaderboard-item';
      
      const badgeClass = idx === 0 ? 'gold' : idx === 1 ? 'silver' : idx === 2 ? 'bronze' : '';
      
      item.innerHTML = `
        <div class="faction-rank-info">
          <span class="rank-badge ${badgeClass}">${idx + 1}</span>
          <span style="font-weight: 600; color: #f1f5f9;">u/${c.username}</span>
        </div>
        <span class="score-badge">${c.score} acts</span>
      `;
      contributorsList.appendChild(item);
    });
  }
}

// ── Phaser Config & Initialization ───────────────────────────────────────────
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: window.innerWidth,
  height: window.innerHeight,
  backgroundColor: '#05050f',
  parent: 'game-container',
  scene: [BootScene, MapScene, HUDScene],
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  render: {
    antialias: true,
    pixelArt: false,
  },
};

export const game = new Phaser.Game(config);

// ── DOM Listeners ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Leaderboard toggles
  const toggleBtn = document.getElementById('leaderboard-toggle-btn')!;
  const closeBtn = document.getElementById('sidebar-close-btn')!;
  const sidebar = document.getElementById('sidebar')!;
  
  toggleBtn.addEventListener('click', () => {
    sidebar.classList.toggle('open');
  });
  closeBtn.addEventListener('click', () => {
    sidebar.classList.remove('open');
  });
  
  // Faction modal join button click
  const modal = document.getElementById('faction-modal')!;
  const submitBtn = document.getElementById('faction-submit-btn')!;
  const input = document.getElementById('faction-name-input') as HTMLInputElement;
  const errorText = document.getElementById('faction-error')!;
  
  submitBtn.addEventListener('click', async () => {
    let value = input.value.trim();
    if (!value) {
      errorText.textContent = "Please enter a subreddit name.";
      return;
    }
    
    // Automatically format if user forgot "r/" prefix
    if (!value.startsWith('r/') && !value.startsWith('R/')) {
      value = 'r/' + value;
    } else if (value.startsWith('R/')) {
      value = 'r/' + value.slice(2);
    }
    
    submitBtn.setAttribute('disabled', 'true');
    errorText.textContent = "";
    
    try {
      const res = await bridge.joinFaction(value);
      if (!res.success) {
        errorText.textContent = res.error || "Failed to join faction.";
        submitBtn.removeAttribute('disabled');
        return;
      }
      
      // Hide modal
      modal.classList.remove('open');
      
      // Tell HUD scene that faction has been registered
      const hudScene = game.scene.getScene('HUDScene');
      if (hudScene) {
        hudScene.events.emit('faction-joined', res.faction, res.ap);
      }
    } catch (e) {
      errorText.textContent = "Connection error. Please try again.";
      submitBtn.removeAttribute('disabled');
    }
  });
});

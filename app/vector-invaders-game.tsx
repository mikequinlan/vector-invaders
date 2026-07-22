"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const WIDTH = 960;
const HEIGHT = 720;
const FIXED_STEP = 1 / 120;
const VERSION = "1.0.0";

const COLORS = {
  ink: "#e6ffef",
  dim: "#6a9280",
  green: "#53ff7e",
  darkGreen: "#09321b",
  cyan: "#46e2ff",
  magenta: "#ff56b2",
  yellow: "#ffde59",
  red: "#ff5353",
  orange: "#ff9872",
  space: "#050912",
  panel: "#0b1622",
};

type Scene = "title" | "playing" | "paused" | "game-over";
type EnemyMode = "formation" | "diving" | "returning";
type Control = "left" | "right" | "fire";

type Enemy = {
  x: number;
  y: number;
  slotX: number;
  slotY: number;
  row: number;
  column: number;
  kind: number;
  points: number;
  mode: EnemyMode;
  diveTime: number;
  alive: boolean;
};

type Bullet = {
  x: number;
  y: number;
  velocityY: number;
  friendly: boolean;
  width: number;
  height: number;
  alive: boolean;
};

type ShieldBlock = {
  x: number;
  y: number;
  width: number;
  height: number;
  health: number;
};

type Particle = {
  x: number;
  y: number;
  velocityX: number;
  velocityY: number;
  color: string;
  life: number;
  size: number;
};

type Star = {
  x: number;
  y: number;
  size: number;
  phase: number;
};

type Saucer = {
  x: number;
  y: number;
  direction: number;
};

type GameStatus = {
  scene: Scene;
  muted: boolean;
  effectsEnabled: boolean;
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function overlaps(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
) {
  return (
    ax - aw / 2 < bx + bw / 2 &&
    ax + aw / 2 > bx - bw / 2 &&
    ay - ah / 2 < by + bh / 2 &&
    ay + ah / 2 > by - bh / 2
  );
}

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let mixed = value;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

class SoundBank {
  private context: AudioContext | null = null;
  enabled = true;

  private getContext() {
    if (!this.context) {
      const BrowserAudioContext =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (BrowserAudioContext) {
        this.context = new BrowserAudioContext();
      }
    }
    if (this.context?.state === "suspended") {
      void this.context.resume();
    }
    return this.context;
  }

  toggle() {
    this.enabled = !this.enabled;
  }

  play(name: string) {
    if (!this.enabled) return;
    const context = this.getContext();
    if (!context) return;

    const presets: Record<
      string,
      [number, number, number, OscillatorType | "noise", number?]
    > = {
      shoot: [520, 0.07, 0.2, "square", 260],
      enemyShoot: [180, 0.09, 0.15, "square"],
      hit: [150, 0.16, 0.22, "noise"],
      playerHit: [105, 0.45, 0.25, "noise"],
      saucer: [720, 0.12, 0.12, "triangle", 900],
      level: [330, 0.4, 0.18, "triangle", 880],
      stepLow: [76, 0.045, 0.1, "square"],
      stepHigh: [91, 0.045, 0.1, "square"],
      menu: [440, 0.06, 0.13, "triangle"],
    };
    const preset = presets[name];
    if (!preset) return;

    const [frequency, duration, volume, waveform, endFrequency] = preset;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    gain.connect(context.destination);

    if (waveform === "noise") {
      const sampleCount = Math.max(1, Math.floor(context.sampleRate * duration));
      const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
      const data = buffer.getChannelData(0);
      let noiseSeed = 0x1234abcd;
      for (let index = 0; index < sampleCount; index += 1) {
        noiseSeed ^= noiseSeed << 13;
        noiseSeed ^= noiseSeed >>> 17;
        noiseSeed ^= noiseSeed << 5;
        data[index] = (((noiseSeed >>> 0) & 0xffff) / 32767.5 - 1) * (1 - index / sampleCount);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.start(now);
      source.stop(now + duration);
      return;
    }

    const oscillator = context.createOscillator();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, now);
    if (endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(endFrequency, now + duration);
    }
    oscillator.connect(gain);
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  close() {
    if (this.context) {
      void this.context.close();
      this.context = null;
    }
  }
}

class VectorInvadersEngine {
  private canvas: HTMLCanvasElement;
  private context: CanvasRenderingContext2D;
  private onStatus: (status: GameStatus) => void;
  private audio = new SoundBank();
  private running = true;
  private lastFrame = 0;
  private accumulator = 0;
  private animationFrame = 0;
  private animationTime = 0;
  private lastTitleClick = -10;
  private keys = new Set<string>();
  private brandIcon = new Image();
  private stars: Star[];

  scene: Scene = "title";
  effectsEnabled = true;
  score = 0;
  highScore = 0;
  lives = 3;
  level = 1;
  player = { x: WIDTH / 2, y: 650, invulnerableFor: 0 };
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  shields: ShieldBlock[] = [];
  particles: Particle[] = [];
  saucer: Saucer | null = null;
  formationDirection = 1;
  waveSize = 55;
  shotCooldown = 0;
  enemyShotTimer = 1;
  diveTimer = 5;
  saucerTimer = 13;
  formationBeatTimer = 0;
  formationBeatHigh = false;
  levelBannerTimer = 0;
  fireHeld = false;

  constructor(canvas: HTMLCanvasElement, onStatus: (status: GameStatus) => void) {
    this.canvas = canvas;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    this.context = context;
    this.onStatus = onStatus;
    this.brandIcon.src = "/vector-invaders-icon.png";
    this.brandIcon.addEventListener("load", () => this.draw());

    const random = seededRandom(1980);
    this.stars = Array.from({ length: 100 }, () => ({
      x: Math.floor(random() * WIDTH),
      y: 70 + Math.floor(random() * (HEIGHT - 70)),
      size: random() > 0.82 ? 2 : 1,
      phase: random() * 2,
    }));
    this.draw();
  }

  get status(): GameStatus {
    return {
      scene: this.scene,
      muted: !this.audio.enabled,
      effectsEnabled: this.effectsEnabled,
    };
  }

  private emitStatus() {
    this.onStatus(this.status);
  }

  frame = (timestamp: number) => {
    if (!this.running) return;
    if (!this.lastFrame) this.lastFrame = timestamp;
    const frameTime = Math.min((timestamp - this.lastFrame) / 1000, 0.1);
    this.lastFrame = timestamp;
    this.accumulator += frameTime;
    while (this.accumulator >= FIXED_STEP) {
      this.update(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
    }
    this.draw();
    this.animationFrame = requestAnimationFrame(this.frame);
  };

  startLoop() {
    this.animationFrame = requestAnimationFrame(this.frame);
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.animationFrame);
    this.audio.close();
  }

  startNewGame() {
    this.score = 0;
    this.lives = 3;
    this.level = 1;
    this.player = { x: WIDTH / 2, y: 650, invulnerableFor: 0 };
    this.bullets = [];
    this.particles = [];
    this.shields = this.createShields();
    this.saucer = null;
    this.startWave();
    this.scene = "playing";
    this.fireHeld = false;
    this.audio.play("menu");
    this.emitStatus();
  }

  private startWave() {
    this.enemies = this.createWave(this.level);
    this.waveSize = this.enemies.length;
    this.formationDirection = 1;
    this.enemyShotTimer = Math.max(0.35, 1 - this.level * 0.06);
    this.diveTimer = Math.max(2.8, 6 - this.level * 0.35);
    this.saucerTimer = 10 + Math.random() * 7;
    this.formationBeatTimer = 0;
    this.levelBannerTimer = this.level > 1 ? 1.8 : 0;
  }

  private createWave(level: number) {
    const enemies: Enemy[] = [];
    const startY = 145 + Math.min(3, level - 1) * 7;
    for (let row = 0; row < 5; row += 1) {
      const kind = row === 0 ? 0 : row < 3 ? 1 : 2;
      const points = [30, 20, 10][kind];
      for (let column = 0; column < 11; column += 1) {
        const x = 168 + column * 62;
        const y = startY + row * 46;
        enemies.push({
          x,
          y,
          slotX: x,
          slotY: y,
          row,
          column,
          kind,
          points,
          mode: "formation",
          diveTime: 0,
          alive: true,
        });
      }
    }
    return enemies;
  }

  private createShields() {
    const blocks: ShieldBlock[] = [];
    const blockSize = 8;
    for (const centerX of [185, 380, 580, 775]) {
      const left = centerX - (12 * blockSize) / 2;
      for (let row = 0; row < 6; row += 1) {
        for (let column = 0; column < 12; column += 1) {
          const topCorner = row === 0 && (column < 2 || column > 9);
          const lowerTunnel = row >= 4 && column >= 4 && column <= 7;
          if (!topCorner && !lowerTunnel) {
            blocks.push({
              x: left + column * blockSize,
              y: 550 + row * blockSize,
              width: blockSize,
              height: blockSize,
              health: 2,
            });
          }
        }
      }
    }
    return blocks;
  }

  setControl(control: Control, active: boolean) {
    if (control === "left" || control === "right") {
      const key = control === "left" ? "ArrowLeft" : "ArrowRight";
      if (active) this.keys.add(key);
      else this.keys.delete(key);
      return;
    }
    this.fireHeld = active;
    if (active) this.tryPlayerShot();
  }

  keyDown(code: string) {
    this.keys.add(code);
    const key = code.toLowerCase();
    if (key === "keym") {
      this.toggleSound();
      return;
    }
    if (key === "keyf") {
      this.toggleEffects();
      return;
    }
    if (this.scene === "title") {
      if (code === "Enter" || code === "Space") this.startNewGame();
    } else if (this.scene === "playing") {
      if (code === "Escape" || key === "keyp") this.togglePause();
      else if (code === "Space") {
        this.fireHeld = true;
        this.tryPlayerShot();
      }
    } else if (this.scene === "paused") {
      if (code === "Escape" || key === "keyp") this.togglePause();
    } else if (this.scene === "game-over") {
      if (code === "Enter" || code === "Space" || key === "keyr") {
        this.startNewGame();
      } else if (code === "Escape") {
        this.scene = "title";
        this.emitStatus();
      }
    }
  }

  keyUp(code: string) {
    this.keys.delete(code);
    if (code === "Space") this.fireHeld = false;
  }

  canvasPointer(x: number, y: number, now: number) {
    if (this.scene === "title") {
      const doubleClick = now - this.lastTitleClick <= 0.32;
      this.lastTitleClick = now;
      if ((x >= 330 && x <= 630 && y >= 425 && y <= 483) || doubleClick) {
        this.startNewGame();
      }
    } else if (this.scene === "game-over") {
      if (x >= 330 && x <= 630 && y >= 485 && y <= 543) this.startNewGame();
    } else if (this.scene === "playing") {
      this.tryPlayerShot();
    }
  }

  togglePause() {
    if (this.scene === "playing") {
      this.scene = "paused";
      this.fireHeld = false;
      this.keys.delete("Space");
      this.audio.play("menu");
    } else if (this.scene === "paused") {
      this.scene = "playing";
      this.audio.play("menu");
    }
    this.emitStatus();
  }

  pauseForVisibility() {
    if (this.scene === "playing") this.togglePause();
  }

  toggleSound() {
    this.audio.toggle();
    if (this.audio.enabled) this.audio.play("menu");
    this.emitStatus();
  }

  toggleEffects() {
    this.effectsEnabled = !this.effectsEnabled;
    this.audio.play("menu");
    this.emitStatus();
  }

  private update(dt: number) {
    this.animationTime += dt;
    for (const particle of this.particles) {
      particle.x += particle.velocityX * dt;
      particle.y += particle.velocityY * dt;
      particle.velocityX *= 0.985;
      particle.velocityY *= 0.985;
      particle.life -= dt;
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);
    if (this.scene !== "playing") return;

    this.player.invulnerableFor = Math.max(0, this.player.invulnerableFor - dt);
    this.shotCooldown = Math.max(0, this.shotCooldown - dt);
    this.levelBannerTimer = Math.max(0, this.levelBannerTimer - dt);
    const movingLeft = this.keys.has("ArrowLeft") || this.keys.has("KeyA");
    const movingRight = this.keys.has("ArrowRight") || this.keys.has("KeyD");
    const movement = Number(movingRight) - Number(movingLeft);
    this.player.x = clamp(this.player.x + movement * 430 * dt, 40, WIDTH - 40);
    if (this.fireHeld) this.tryPlayerShot();

    this.moveFormation(dt);
    for (const enemy of this.enemies) this.updateEnemy(enemy, dt);
    this.updateEnemyActions(dt);
    this.updateSaucer(dt);

    for (const bullet of this.bullets) {
      bullet.y += bullet.velocityY * dt;
      if (bullet.y < 70 || bullet.y > HEIGHT + 20) bullet.alive = false;
    }
    this.resolveCollisions();
    this.bullets = this.bullets.filter((bullet) => bullet.alive);
    this.enemies = this.enemies.filter((enemy) => enemy.alive);

    if (
      this.enemies.some(
        (enemy) => enemy.mode === "formation" && enemy.y + 15 >= this.player.y - 13,
      )
    ) {
      this.endGame();
    } else if (this.enemies.length === 0) {
      this.level += 1;
      this.shields = this.createShields();
      this.bullets = [];
      this.audio.play("level");
      this.startWave();
    }
  }

  private formationSpeed() {
    const cleared = 1 - Math.max(0, this.enemies.length) / this.waveSize;
    return 42 + Math.min(8, Math.max(1, this.level)) * 6 + cleared * 112;
  }

  private moveFormation(dt: number) {
    if (!this.enemies.length) return;
    const speed = this.formationSpeed();
    const formation = this.enemies.filter((enemy) => enemy.mode === "formation");
    if (formation.length) {
      const left = Math.min(...formation.map((enemy) => enemy.slotX - 21));
      const right = Math.max(...formation.map((enemy) => enemy.slotX + 21));
      const proposed = this.formationDirection * speed * dt;
      if (right + proposed >= WIDTH - 34 || left + proposed <= 34) {
        this.formationDirection *= -1;
        for (const enemy of this.enemies) enemy.slotY += 18;
      } else {
        for (const enemy of this.enemies) enemy.slotX += proposed;
      }
    }
    this.formationBeatTimer -= dt;
    if (this.formationBeatTimer <= 0) {
      this.audio.play(this.formationBeatHigh ? "stepHigh" : "stepLow");
      this.formationBeatHigh = !this.formationBeatHigh;
      this.formationBeatTimer = Math.max(0.09, 0.52 - speed / 430);
    }
  }

  private updateEnemy(enemy: Enemy, dt: number) {
    if (enemy.mode === "formation") {
      enemy.x = enemy.slotX;
      enemy.y = enemy.slotY;
      return;
    }
    if (enemy.mode === "diving") {
      enemy.diveTime += dt;
      const steering = clamp((this.player.x - enemy.x) / 180, -1, 1);
      enemy.x += (steering * 72 + Math.sin(enemy.diveTime * 6) * 54) * dt;
      enemy.y += (120 + Math.min(120, enemy.diveTime * 26)) * dt;
      if (enemy.y > HEIGHT + 45) {
        enemy.mode = "returning";
        enemy.x = enemy.slotX;
        enemy.y = -35;
      }
      return;
    }
    const deltaX = enemy.slotX - enemy.x;
    const deltaY = enemy.slotY - enemy.y;
    const distance = Math.hypot(deltaX, deltaY);
    if (distance < 5) {
      enemy.x = enemy.slotX;
      enemy.y = enemy.slotY;
      enemy.mode = "formation";
    } else if (distance > 0) {
      const travel = Math.min(distance, 250 * dt);
      enemy.x += (deltaX / distance) * travel;
      enemy.y += (deltaY / distance) * travel;
    }
  }

  private updateEnemyActions(dt: number) {
    this.enemyShotTimer -= dt;
    if (this.enemyShotTimer <= 0 && this.enemies.length) {
      const formation = this.enemies.filter((enemy) => enemy.mode === "formation");
      const frontline = new Map<number, Enemy>();
      for (const enemy of formation) {
        const current = frontline.get(enemy.column);
        if (!current || enemy.y > current.y) frontline.set(enemy.column, enemy);
      }
      const shooters = [...frontline.values()];
      if (shooters.length) {
        const shooter = shooters[Math.floor(Math.random() * shooters.length)];
        this.bullets.push({
          x: shooter.x,
          y: shooter.y + 23,
          velocityY: 330 + this.level * 12,
          friendly: false,
          width: 5,
          height: 14,
          alive: true,
        });
        this.audio.play("enemyShoot");
      }
      const base = Math.max(0.28, 1.05 - this.level * 0.055);
      this.enemyShotTimer = base * (0.72 + Math.random() * 0.56);
    }

    this.diveTimer -= dt;
    if (this.diveTimer <= 0 && this.level >= 2) {
      const candidates = this.enemies.filter(
        (enemy) => enemy.mode === "formation" && enemy.row <= 2,
      );
      const activeDivers = this.enemies.filter((enemy) => enemy.mode === "diving").length;
      if (candidates.length && activeDivers < Math.min(3, this.level)) {
        const minimumDistance = Math.min(
          ...candidates.map((enemy) => Math.abs(enemy.x - this.player.x)),
        );
        const nearPlayer = candidates.filter(
          (enemy) => Math.abs(enemy.x - this.player.x) <= minimumDistance + 120,
        );
        const diver = nearPlayer[Math.floor(Math.random() * nearPlayer.length)];
        diver.mode = "diving";
        diver.diveTime = 0;
      }
      const minimum = Math.max(1.8, 5.5 - this.level * 0.35);
      const maximum = Math.max(3, 7.3 - this.level * 0.3);
      this.diveTimer = minimum + Math.random() * (maximum - minimum);
    }
  }

  private updateSaucer(dt: number) {
    if (this.saucer) {
      this.saucer.x += this.saucer.direction * 145 * dt;
      if (this.saucer.x < -80 || this.saucer.x > WIDTH + 80) {
        this.saucer = null;
        this.saucerTimer = 12 + Math.random() * 10;
      }
      return;
    }
    this.saucerTimer -= dt;
    if (this.saucerTimer <= 0) {
      const direction = Math.random() < 0.5 ? -1 : 1;
      this.saucer = { x: direction > 0 ? -55 : WIDTH + 55, y: 98, direction };
      this.audio.play("saucer");
    }
  }

  private tryPlayerShot() {
    const friendlyCount = this.bullets.filter((bullet) => bullet.friendly).length;
    if (this.scene !== "playing" || this.shotCooldown > 0 || friendlyCount >= 3) return;
    this.bullets.push({
      x: this.player.x,
      y: this.player.y - 23,
      velocityY: -650,
      friendly: true,
      width: 4,
      height: 15,
      alive: true,
    });
    this.shotCooldown = 0.24;
    this.audio.play("shoot");
  }

  private resolveCollisions() {
    for (const bullet of this.bullets) {
      if (!bullet.alive) continue;
      const shieldIndex = this.shields.findIndex((block) =>
        overlaps(
          bullet.x,
          bullet.y,
          bullet.width,
          bullet.height,
          block.x + block.width / 2,
          block.y + block.height / 2,
          block.width,
          block.height,
        ),
      );
      if (shieldIndex >= 0) {
        bullet.alive = false;
        this.shields[shieldIndex].health -= 1;
        if (this.shields[shieldIndex].health <= 0) this.shields.splice(shieldIndex, 1);
        continue;
      }

      if (bullet.friendly) {
        if (
          this.saucer &&
          overlaps(bullet.x, bullet.y, bullet.width, bullet.height, this.saucer.x, 98, 64, 24)
        ) {
          bullet.alive = false;
          this.score += 100 + Math.floor(Math.random() * 3) * 50;
          this.explosion(this.saucer.x, this.saucer.y, COLORS.red, 22);
          this.audio.play("hit");
          this.saucer = null;
          this.saucerTimer = 12 + Math.random() * 10;
          continue;
        }
        const enemy = this.enemies.find(
          (candidate) =>
            candidate.alive &&
            overlaps(
              bullet.x,
              bullet.y,
              bullet.width,
              bullet.height,
              candidate.x,
              candidate.y,
              42,
              30,
            ),
        );
        if (enemy) {
          bullet.alive = false;
          enemy.alive = false;
          this.score += enemy.points;
          this.explosion(enemy.x, enemy.y, [COLORS.magenta, COLORS.cyan, COLORS.yellow][enemy.kind], 14);
          this.audio.play("hit");
        }
      } else if (
        this.player.invulnerableFor <= 0 &&
        overlaps(bullet.x, bullet.y, bullet.width, bullet.height, this.player.x, this.player.y, 54, 26)
      ) {
        bullet.alive = false;
        this.hitPlayer();
      }
    }

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      if (
        this.player.invulnerableFor <= 0 &&
        overlaps(enemy.x, enemy.y, 42, 30, this.player.x, this.player.y, 54, 26)
      ) {
        enemy.alive = false;
        this.hitPlayer();
      }
      if (enemy.y + 15 >= 550) {
        this.shields = this.shields.filter(
          (block) =>
            !overlaps(
              enemy.x,
              enemy.y,
              42,
              30,
              block.x + block.width / 2,
              block.y + block.height / 2,
              block.width,
              block.height,
            ),
        );
      }
    }
  }

  private hitPlayer() {
    this.explosion(this.player.x, this.player.y, COLORS.green, 32);
    this.audio.play("playerHit");
    this.lives = Math.max(0, this.lives - 1);
    if (this.lives === 0) {
      this.endGame();
    } else {
      this.player.x = WIDTH / 2;
      this.player.invulnerableFor = 2;
      this.bullets = this.bullets.filter((bullet) => bullet.friendly);
    }
  }

  private endGame() {
    this.highScore = Math.max(this.highScore, this.score);
    this.scene = "game-over";
    this.fireHeld = false;
    this.emitStatus();
  }

  private explosion(x: number, y: number, color: string, count: number) {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 45 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        velocityX: Math.cos(angle) * speed,
        velocityY: Math.sin(angle) * speed,
        color,
        life: 0.22 + Math.random() * 0.43,
        size: 2 + Math.floor(Math.random() * 4),
      });
    }
  }

  private draw() {
    const ctx = this.context;
    ctx.fillStyle = COLORS.space;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    this.drawStars();
    if (this.scene === "title") this.drawTitle();
    else {
      this.drawPlayfield();
      if (this.scene === "paused") this.drawPause();
      else if (this.scene === "game-over") this.drawGameOver();
    }
    if (this.effectsEnabled) this.drawCrtEffect();
  }

  private drawStars() {
    const ctx = this.context;
    for (const star of this.stars) {
      const brightness = 65 + Math.floor(45 * (1 + Math.sin(this.animationTime * 1.8 + star.phase)));
      ctx.fillStyle = `rgb(${Math.floor(brightness / 2)}, ${brightness}, ${brightness})`;
      ctx.fillRect(star.x, star.y, star.size, star.size);
    }
  }

  private drawPlayfield() {
    const ctx = this.context;
    ctx.strokeStyle = COLORS.dim;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(28, 67);
    ctx.lineTo(WIDTH - 28, 67);
    ctx.stroke();
    this.text(`SCORE ${this.score.toString().padStart(6, "0")}`, 30, 22, 25, COLORS.ink, "left", true);
    this.text(
      `HIGH ${Math.max(this.highScore, this.score).toString().padStart(6, "0")}`,
      WIDTH / 2,
      22,
      25,
      COLORS.cyan,
      "center",
      true,
    );
    this.text(`LIVES ${"▲".repeat(this.lives)}`, WIDTH - 30, 22, 25, COLORS.green, "right", true);

    for (const block of this.shields) {
      ctx.fillStyle = block.health === 2 ? COLORS.green : "#30a554";
      ctx.fillRect(block.x, block.y, block.width, block.height);
    }
    const enemyFrame = Math.floor(this.animationTime * 3.2) % 2;
    for (const enemy of this.enemies) this.drawEnemy(enemy, enemyFrame);
    if (this.saucer) this.drawSaucer(this.saucer);
    for (const bullet of this.bullets) this.drawBullet(bullet);
    this.drawPlayer();
    for (const particle of this.particles) {
      ctx.fillStyle = particle.color;
      ctx.fillRect(Math.round(particle.x), Math.round(particle.y), particle.size, particle.size);
    }

    ctx.strokeStyle = COLORS.green;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(24, 680);
    ctx.lineTo(WIDTH - 24, 680);
    ctx.stroke();
    this.text(`WAVE ${this.level}`, 31, 689, 17, COLORS.dim);
    const status = this.audio.enabled ? "SOUND ON" : "MUTED";
    const effect = this.effectsEnabled ? "CRT ON" : "CRT OFF";
    this.text(`${status}  ·  ${effect}  ·  v${VERSION}`, WIDTH - 30, 689, 17, COLORS.dim, "right");
    if (this.levelBannerTimer > 0) {
      this.text(`WAVE ${this.level}`, WIDTH / 2, HEIGHT / 2, 48, COLORS.yellow, "center", true);
    }
  }

  private drawEnemy(enemy: Enemy, frame: number) {
    const ctx = this.context;
    const color = [COLORS.magenta, COLORS.cyan, COLORS.yellow][enemy.kind];
    const left = enemy.x - 21;
    const top = enemy.y - 15;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (enemy.kind === 0) {
      ctx.beginPath();
      ctx.ellipse(enemy.x, top + 13.5, 18, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(left + 9, top + 2, 24, 18);
    } else if (enemy.kind === 1) {
      ctx.beginPath();
      ctx.moveTo(enemy.x, top);
      ctx.lineTo(left + 39, enemy.y - 1);
      ctx.lineTo(left + 34, top + 26);
      ctx.lineTo(left + 8, top + 26);
      ctx.lineTo(left + 3, enemy.y - 1);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(left + 5, top + 7, 32, 17);
      ctx.fillRect(left + 11, top + 2, 20, 5);
    }
    ctx.fillStyle = COLORS.space;
    ctx.fillRect(enemy.x - 10, enemy.y - 5, 5, 5);
    ctx.fillRect(enemy.x + 5, enemy.y - 5, 5, 5);
    const legs =
      enemy.kind === 0
        ? frame
          ? [-14, -4, 6, 14]
          : [-16, -6, 6, 16]
        : enemy.kind === 1
          ? frame
            ? [-15, -5, 5, 15]
            : [-12, -3, 3, 12]
          : frame
            ? [-14, -5, 5, 14]
            : [-17, -6, 6, 17];
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    for (const offset of legs) {
      ctx.beginPath();
      ctx.moveTo(enemy.x + offset, top + 23);
      ctx.lineTo(enemy.x + offset, top + 30);
      ctx.stroke();
    }
  }

  private drawSaucer(saucer: Saucer) {
    const ctx = this.context;
    ctx.fillStyle = COLORS.red;
    ctx.beginPath();
    ctx.ellipse(saucer.x, saucer.y, 32, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.orange;
    ctx.beginPath();
    ctx.ellipse(saucer.x, saucer.y - 6.5, 16, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.space;
    ctx.fillRect(saucer.x - 22, saucer.y, 44, 3);
  }

  private drawBullet(bullet: Bullet) {
    const ctx = this.context;
    const left = bullet.x - bullet.width / 2;
    const top = bullet.y - bullet.height / 2;
    ctx.fillStyle = bullet.friendly ? COLORS.cyan : COLORS.magenta;
    ctx.beginPath();
    ctx.roundRect(left, top, bullet.width, bullet.height, 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(left + 1, top + 2.5, Math.max(1, bullet.width - 2), Math.max(2, bullet.height - 5));
  }

  private drawPlayer() {
    if (this.player.invulnerableFor > 0 && Math.floor(this.player.invulnerableFor * 12) % 2 === 0) return;
    const ctx = this.context;
    const left = this.player.x - 27;
    const top = this.player.y - 13;
    ctx.fillStyle = COLORS.green;
    ctx.beginPath();
    ctx.moveTo(left, top + 26);
    ctx.lineTo(left + 5, top + 10);
    ctx.lineTo(this.player.x - 8, top + 10);
    ctx.lineTo(this.player.x - 5, top);
    ctx.lineTo(this.player.x + 5, top);
    ctx.lineTo(this.player.x + 8, top + 10);
    ctx.lineTo(left + 49, top + 10);
    ctx.lineTo(left + 54, top + 26);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = COLORS.darkGreen;
    ctx.lineWidth = 2;
    ctx.strokeRect(left + 6, top + 7, 42, 12);
  }

  private drawTitle() {
    this.text("VECTOR", WIDTH / 2, 115, 68, COLORS.cyan, "center", true);
    this.text("INVADERS", WIDTH / 2, 187, 68, COLORS.magenta, "center", true);
    if (this.brandIcon.complete && this.brandIcon.naturalWidth > 0) {
      this.context.drawImage(this.brandIcon, WIDTH / 2 - 46, 242, 92, 92);
    } else {
      this.drawEnemy(
        {
          x: WIDTH / 2,
          y: 288,
          slotX: WIDTH / 2,
          slotY: 288,
          row: 0,
          column: 0,
          kind: 1,
          points: 20,
          mode: "formation",
          diveTime: 0,
          alive: true,
        },
        0,
      );
    }
    this.text(
      "A SMALL GAME WITH ALL THE INTERESTING BITS EXPOSED",
      WIDTH / 2,
      350,
      17,
      COLORS.dim,
      "center",
    );
    this.button(330, 425, 300, 58, "START GAME", COLORS.green);
    this.text(
      "MOVE  A/D or ←/→     FIRE  SPACE or TAP     PAUSE  P",
      WIDTH / 2,
      520,
      17,
      COLORS.ink,
      "center",
    );
    this.text(
      "M  sound     F  CRT effect     double-click  start",
      WIDTH / 2,
      551,
      17,
      COLORS.dim,
      "center",
    );
    this.text(
      "Fixed simulation · object factory · enemy state machines · procedural audio",
      WIDTH / 2,
      624,
      17,
      COLORS.cyan,
      "center",
    );
    this.text(`WEB VERSION ${VERSION}`, WIDTH / 2, 669, 17, COLORS.dim, "center");
  }

  private drawPause() {
    this.modal(260, 242, 440, 220);
    this.text("PAUSED", WIDTH / 2, 290, 48, COLORS.yellow, "center", true);
    this.text(
      "The simulation is stopped; input events still run.",
      WIDTH / 2,
      365,
      17,
      COLORS.ink,
      "center",
    );
    this.text("Press P or Esc to resume", WIDTH / 2, 410, 17, COLORS.cyan, "center");
  }

  private drawGameOver() {
    this.modal(220, 184, 520, 400);
    this.text("GAME OVER", WIDTH / 2, 235, 48, COLORS.red, "center", true);
    this.text(`SCORE  ${this.score.toString().padStart(6, "0")}`, WIDTH / 2, 330, 25, COLORS.ink, "center", true);
    this.text(`HIGH   ${this.highScore.toString().padStart(6, "0")}`, WIDTH / 2, 370, 25, COLORS.cyan, "center", true);
    this.button(330, 485, 300, 58, "PLAY AGAIN", COLORS.green);
    this.text("Enter / R to restart  ·  Esc for title", WIDTH / 2, 558, 17, COLORS.dim, "center");
  }

  private modal(x: number, y: number, width: number, height: number) {
    const ctx = this.context;
    ctx.fillStyle = "rgba(0, 0, 0, 0.59)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = COLORS.panel;
    ctx.strokeStyle = COLORS.dim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 10);
    ctx.fill();
    ctx.stroke();
  }

  private button(x: number, y: number, width: number, height: number, label: string, color: string) {
    const ctx = this.context;
    ctx.fillStyle = COLORS.panel;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 8);
    ctx.fill();
    ctx.stroke();
    this.text(label, x + width / 2, y + 16, 25, color, "center", true);
  }

  private text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    align: CanvasTextAlign = "left",
    bold = false,
  ) {
    const ctx = this.context;
    ctx.fillStyle = color;
    ctx.font = `${bold ? 700 : 400} ${size}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = "top";
    ctx.fillText(value, x, y);
  }

  private drawCrtEffect() {
    const ctx = this.context;
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.165)";
    for (let y = 0; y < HEIGHT; y += 4) ctx.fillRect(0, y, WIDTH, 1);
    const gradient = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 260, WIDTH / 2, HEIGHT / 2, 610);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    gradient.addColorStop(0.72, "rgba(0, 0, 0, 0.08)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0.6)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.restore();
  }
}

export function VectorInvadersGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<VectorInvadersEngine | null>(null);
  const [status, setStatus] = useState<GameStatus>({
    scene: "title",
    muted: false,
    effectsEnabled: true,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = new VectorInvadersEngine(canvas, setStatus);
    gameRef.current = game;
    game.startLoop();

    const keyDown = (event: KeyboardEvent) => {
      if (["ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
      if (!event.repeat || event.code === "Space") game.keyDown(event.code);
    };
    const keyUp = (event: KeyboardEvent) => game.keyUp(event.code);
    const visibilityChange = () => {
      if (document.hidden) game.pauseForVisibility();
    };
    window.addEventListener("keydown", keyDown, { passive: false });
    window.addEventListener("keyup", keyUp);
    document.addEventListener("visibilitychange", visibilityChange);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      document.removeEventListener("visibilitychange", visibilityChange);
      game.destroy();
      gameRef.current = null;
    };
  }, []);

  const canvasPointer = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.currentTarget.focus();
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    gameRef.current?.canvasPointer(x, y, performance.now() / 1000);
  }, []);

  const beginControl = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>, control: Control) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gameRef.current?.setControl(control, true);
    },
    [],
  );
  const endControl = useCallback((control: Control) => {
    gameRef.current?.setControl(control, false);
  }, []);

  return (
    <main className="game-page">
      <section className="game-shell" aria-labelledby="game-title">
        <header className="game-header">
          <div>
            <p className="eyebrow">Browser edition</p>
            <h1 id="game-title">Vector Invaders</h1>
          </div>
          <p className="version-badge">WEB · v{VERSION}</p>
        </header>

        <div className="canvas-frame">
          <canvas
            ref={canvasRef}
            className="game-canvas"
            width={WIDTH}
            height={HEIGHT}
            tabIndex={0}
            onPointerDown={canvasPointer}
            onContextMenu={(event) => event.preventDefault()}
            aria-label="Vector Invaders game. Use the start button inside the game, Enter, or Space to begin."
          />
        </div>

        <div className="control-deck" aria-label="Game controls">
          <div className="movement-controls">
            <button
              type="button"
              className="arcade-button move-button"
              aria-label="Move left"
              onPointerDown={(event) => beginControl(event, "left")}
              onPointerUp={() => endControl("left")}
              onPointerCancel={() => endControl("left")}
              onLostPointerCapture={() => endControl("left")}
            >
              <span aria-hidden="true">←</span>
              <small>LEFT</small>
            </button>
            <button
              type="button"
              className="arcade-button move-button"
              aria-label="Move right"
              onPointerDown={(event) => beginControl(event, "right")}
              onPointerUp={() => endControl("right")}
              onPointerCancel={() => endControl("right")}
              onLostPointerCapture={() => endControl("right")}
            >
              <span aria-hidden="true">→</span>
              <small>RIGHT</small>
            </button>
          </div>
          <button
            type="button"
            className="arcade-button fire-button"
            aria-label="Fire"
            onPointerDown={(event) => beginControl(event, "fire")}
            onPointerUp={() => endControl("fire")}
            onPointerCancel={() => endControl("fire")}
            onLostPointerCapture={() => endControl("fire")}
          >
            <span aria-hidden="true">●</span>
            <small>FIRE</small>
          </button>
          <div className="utility-controls">
            <button
              type="button"
              className="utility-button"
              onClick={() => gameRef.current?.togglePause()}
              disabled={status.scene === "title" || status.scene === "game-over"}
            >
              {status.scene === "paused" ? "Resume" : "Pause"}
            </button>
            <button type="button" className="utility-button" onClick={() => gameRef.current?.toggleSound()}>
              {status.muted ? "Sound off" : "Sound on"}
            </button>
            <button type="button" className="utility-button" onClick={() => gameRef.current?.toggleEffects()}>
              CRT {status.effectsEnabled ? "on" : "off"}
            </button>
          </div>
        </div>

        <p className="keyboard-hint">
          <span>A/D or arrows</span> move · <span>Space or tap</span> fires · <span>P / Esc</span> pauses · <span>M</span> sound · <span>F</span> CRT
        </p>
        <p className="sr-only" aria-live="polite">
          Game state: {status.scene.replace("-", " ")}.
        </p>
      </section>
    </main>
  );
}

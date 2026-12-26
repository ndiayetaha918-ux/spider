/** Point d'entrée : assemble les modules et fait tourner la boucle de jeu. */
import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { STEP, cfg, loadConfig, onConfigChange } from './config.ts';
import { Sound } from './audio/audio.ts';
import { CameraRig } from './camera/rig.ts';
import { clamp, lerp } from './core/math.ts';
import { Input } from './input/input.ts';
import { TouchControls } from './input/touch.ts';
import { Autopilot, makeIntent } from './player/autopilot.ts';
import { HeroView } from './player/heroView.ts';
import { Player } from './player/player.ts';
import { FrameMeter, QUALITIES, loadPrefs, savePrefs } from './quality.ts';
import { CityView } from './render/cityView.ts';
import { Effects } from './render/effects.ts';
import { shared, syncColors } from './render/shared.ts';
import { makeSky } from './render/sky.ts';
import { Ui } from './ui/ui.ts';
import { City } from './world/city.ts';

const params = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const uiRoot = document.querySelector<HTMLElement>('#ui')!;

if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
  Object.assign(cfg.comfort, { shake: 0, tilt: 0.2, fov: 0.35, streaks: 0.4 });
}
loadConfig();
const prefs = loadPrefs();
const forced = params.get('q');
if (forced && forced in QUALITIES) prefs.quality = forced as keyof typeof QUALITIES;
if (params.has('fps') || params.has('bot')) prefs.fps = true;

function start(): void {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
  renderer.info.autoReset = true;
  const scene = new Scene();
  const camera = new PerspectiveCamera(cfg.camera.fov, 1, 0.1, 6000);
  const city = new City();
  const cityView = new CityView(city);
  const hero = new HeroView();
  const fx = new Effects();
  scene.add(makeSky(), cityView.group, hero.group, fx.group);

  const player = new Player(city);
  const rig = new CameraRig(city);
  const input = new Input(canvas);
  const sound = new Sound();
  const meter = new FrameMeter();
  const bot = new Autopilot();
  const intent = makeIntent();

  /** En démonstration, le pilote automatique joue derrière l'écran titre. */
  let demo = true;
  let paused = false;
  let acc = 0;
  let last = performance.now();
  let pausedAt = 0;
  let cpu = 0;
  let steps = 0;
  const tips = new Set<string>();

  const pos = new Vector3();
  const heroState = {
    pos, vel: player.vel, mode: player.mode, heading: 0, anchor: player.anchor, side: 0,
    swingAngle: 0, airTime: 0, groundTime: 0, turnRate: 0, diving: false,
  };
  const subject = { pos, vel: player.vel, mode: player.mode, anchor: player.anchor, turnRate: 0, wallTime: 0, moveX: 0, moveY: 0 };

  /* ------------------------------------------------------------ affichage */

  const resize = (): void => {
    const q = QUALITIES[prefs.quality];
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    const ratio = Math.min(devicePixelRatio || 1, q.pixelRatio) * meter.scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const applyQuality = (): void => {
    const q = QUALITIES[prefs.quality];
    cityView.viewDistance = q.viewDistance;
    cityView.detailDistance = q.detailDistance;
    shared.uFog.value = 1.75 / q.viewDistance;
    camera.far = Math.max(5200, q.viewDistance * 2);
    resize();
  };
  const recolor = (): void => {
    syncColors();
    hero.syncColors();
  };
  recolor();
  onConfigChange(recolor);
  addEventListener('resize', resize);

  /* --------------------------------------------------------------- écrans */

  const place = (): void => {
    player.respawn(true);
    player.events.length = 0;
    pos.copy(player.pos);
    rig.snap({ ...subject, pos: player.pos, vel: player.vel }, player.heading);
    fx.clear();
    acc = 0;
  };

  const setPlaying = (on: boolean): void => {
    input.enabled = on;
    input.clear();
    touch.reset();
  };

  const pause = (): void => {
    if (demo || paused) return;
    paused = true;
    pausedAt = performance.now();
    setPlaying(false);
    input.unlock();
    ui.show('pause');
  };
  const resume = (): void => {
    paused = false;
    ui.show('play');
    setPlaying(true);
    sound.start();
    input.lock();
  };

  const ui = new Ui(uiRoot, prefs, {
    play() {
      demo = false;
      paused = false;
      place();
      ui.show('play');
      setPlaying(true);
      sound.start();
      input.lock();
      prefs.seenControls = true;
      savePrefs(prefs);
      tip('start', input.device === 'touch'
        ? "Avancez, sautez du toit, puis maintenez Câble."
        : "Avancez, sautez du toit, puis maintenez le clic (ou Maj) pour lancer un câble.", 6);
    },
    resume,
    restart() {
      place();
      resume();
    },
    quit() {
      demo = true;
      paused = false;
      setPlaying(false);
      place();
      bot.reset(player);
      ui.show('title');
    },
    prefs() {
      savePrefs(prefs);
      meter.scale = 1;
      applyQuality();
    },
    panel(open) {
      if (open) {
        if (paused) resumeQuietly();
        input.unlock();
      } else if (!demo && !paused) input.lock();
    },
  });
  ui.onPause = pause;

  // Le panneau se règle pendant que le jeu tourne : c'est tout son intérêt.
  const resumeQuietly = (): void => {
    paused = false;
    ui.show('play');
    setPlaying(true);
  };

  const touch = new TouchControls(input, uiRoot);
  uiRoot.prepend(touch.root);
  if (matchMedia('(pointer: coarse)').matches) input.use('touch');
  ui.setDevice(input.device);
  input.onDevice = (d) => ui.setDevice(d);
  input.onLockLost = () => {
    if (!ui.panelOpen) pause();
  };
  input.onAction = (a) => {
    if (a === 'fps') ui.toggleFps();
    else if (a === 'mute') sound.muted = !sound.muted;
    else if (demo) return;
    else if (a === 'menu') {
      if (ui.panelOpen) ui.togglePanel(false);
      else if (!paused) pause();
      else if (performance.now() - pausedAt > 350) resume();
    } else if (a === 'panel') ui.togglePanel();
    else if (a === 'respawn' && !paused) place();
  };
  addEventListener('keydown', (e) => {
    if (e.code === 'Enter' && ui.screen === 'title' && !(e.target as HTMLElement).closest?.('button')) uiRoot.querySelector<HTMLElement>('.title .go')?.click();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    last = performance.now();
  });

  function tip(key: string, text: string, seconds = 4.5): void {
    if (tips.has(key) || demo) return;
    tips.add(key);
    ui.say(text, seconds);
  }

  /* --------------------------------------------------------------- boucle */

  const simulate = (dt: number): void => {
    acc += dt;
    let guard = 0;
    while (acc >= STEP && guard++ < 14) {
      acc -= STEP;
      if (demo) player.step(STEP, bot.update(STEP, player));
      else {
        intent.moveX = input.moveX;
        intent.moveY = input.moveY;
        intent.swing = input.swing;
        intent.jump = input.jump;
        intent.dive = input.dive;
        intent.yaw = rig.yaw;
        intent.look.copy(rig.forward);
        intent.eye.copy(camera.position);
        player.step(STEP, intent);
      }
      steps++;
    }
    // Machine trop lente : on ralentit le jeu plutôt que de bloquer l'affichage.
    if (acc > STEP) acc = 0;
  };

  const react = (): void => {
    for (const e of player.events) {
      switch (e.type) {
        case 'attach':
          fx.attach(player.anchor, player.anchorNormal);
          sound.attach();
          tip('release', 'Lâchez en remontant, quand le câble devient vert : vous gagnez de la vitesse.', 5.5);
          break;
        case 'release':
          fx.release();
          sound.release(e.quality);
          if (e.quality > 0.7) {
            rig.kick(e.quality);
            ui.praise();
          }
          break;
        case 'land':
          hero.land(e.impact);
          rig.land(e.impact);
          if (e.impact > 4) sound.land(e.impact);
          break;
        case 'jump':
        case 'kick':
          sound.jump();
          break;
        case 'bump':
          rig.bump(e.impact);
          sound.land(e.impact * 0.7);
          break;
        case 'miss':
          sound.miss();
          tip('miss', "Aucune façade assez haute ici : descendez entre les immeubles.", 3.5);
          break;
        case 'splash':
          fx.clear();
          rig.snap({ ...subject, pos: player.pos, vel: player.vel }, player.heading);
          break;
      }
    }
    player.events.length = 0;
  };

  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    const raw = now - last;
    last = now;
    if (raw <= 0) return;
    const t0 = performance.now();
    const dt = clamp(raw / 1000, 0.0001, 0.1);
    if (raw < 1000 && meter.tick(raw, prefs.adaptive)) resize();

    input.poll(dt);
    const [lx, ly] = input.takeLook();
    rig.look(lx, ly);

    if (!paused) {
      shared.uTime.value += dt;
      simulate(dt);
      const k = acc / STEP;
      pos.lerpVectors(player.prev, player.pos, k);
      if (player.prev.distanceToSquared(player.pos) > 25) pos.copy(player.pos);

      subject.mode = heroState.mode = player.mode;
      subject.turnRate = heroState.turnRate = player.turnRate;
      subject.wallTime = player.wallTime;
      subject.moveX = demo ? 0 : input.moveX;
      subject.moveY = demo ? 0 : input.moveY;
      heroState.heading = player.heading;
      heroState.side = player.side;
      heroState.swingAngle = player.swingAngle;
      heroState.airTime = player.airTime;
      heroState.groundTime = player.groundTime;
      heroState.diving = player.diving;

      react();
      rig.update(dt, subject, camera);
      hero.update(dt, heroState, rig.distance);

      shared.uCam.value.copy(camera.position);
      const focal = (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.domElement.height;
      shared.uPixel.value = focal;
      fx.update(dt, {
        hand: hero.hand,
        ready: player.releaseQuality,
        swinging: player.mode === 'swing',
        next: player.hasNext && !demo ? player.next.point : null,
        pos,
        vel: player.vel,
        floor: city.heightAt(pos.x, pos.z, pos.y - 0.5),
        eye: camera.position,
        focalPixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / innerHeight,
      });
      cityView.update(camera.position, 1);
      ui.hud(dt, {
        speed: player.speed, flow: player.flow, swinging: player.mode === 'swing',
        angle: player.swingAngle, quality: player.releaseQuality,
      });
    }
    sound.update(player.speed, player.turnRate, !demo && !paused);
    renderer.render(scene, camera);

    cpu = lerp(cpu, performance.now() - t0, 0.06);
    const r = renderer.info.render;
    ui.stats(`${meter.fps.toFixed(0)} i/s  1 % : ${meter.worst.toFixed(0)} ms\ncalcul ${cpu.toFixed(1)} ms\n${r.calls} appels  ${(r.triangles / 1000).toFixed(0)} k tri\n${renderer.domElement.width}x${renderer.domElement.height}  ${cityView.loaded} blocs`);
  };

  applyQuality();
  place();
  bot.reset(player);
  cityView.update(player.pos, 99);
  if (params.has('bot')) uiRoot.classList.add('bare');
  requestAnimationFrame((t) => {
    last = t - 16;
    frame(t);
  });

  if (params.has('test')) {
    Object.assign(window, {
      __bs: { player, rig, camera, city, cityView, renderer, input, meter, ui, cfg, sound, Sound, hero, bot, get steps() { return steps; }, get cpu() { return cpu; } },
    });
  }
}

try {
  start();
} catch (err) {
  console.error(err);
  uiRoot.innerHTML = `<section class="title"><div class="slab"><h2>Affichage 3D indisponible</h2>
    <p>Le jeu a besoin de WebGL 2. Activez l'accélération matérielle du navigateur, ou essayez-en un autre.</p></div></section>`;
}

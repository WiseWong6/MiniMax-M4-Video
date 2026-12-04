// Film entry point. createFilm() builds every scene up front and exposes renderAt(t),
// which is a pure function of time (no clocks, no randomness) so the renderer can seek any frame.
import { createStage } from './lib/stage.js';
import { DURATION, setAnalysis } from './lib/music.js';
import { clamp } from './lib/util.js';
import { ANALYSIS } from './data/analysis.js';
import { buildVoid } from './scenes/void.js';
import { buildOcean } from './scenes/ocean.js';
import { buildForest } from './scenes/forest.js';
import { buildCanyon } from './scenes/canyon.js';
import { buildCosmos } from './scenes/cosmos.js';

// The chest equaliser follows the real soundtrack (src/data/analysis.js is written by scripts/build-audio.mjs).
setAnalysis(ANALYSIS);

// [scene builder, start, end) in seconds
const TIMELINE = [
  [buildVoid, 0, 14],
  [buildOcean, 14, 22],
  [buildForest, 22, 30],
  [buildCanyon, 30, 38],
  [buildCosmos, 38, 48],
  [buildVoid, 48, 60],
];

// motionBlur: sub-frames averaged per output frame (0/1 = sharp); shutter: fraction of the frame interval the
// virtual shutter stays open (0.5 = 180 degrees).
export function createFilm(canvas, { width = 1920, height = 1080, mode = 'film', fps = 60, motionBlur: blur = 0, shutter = 0.5 } = {}) {
  let motionBlur = blur;
  const stage = createStage(canvas, width, height, { fps });
  const ctx = { stage, width, height, mode };
  const scenes = TIMELINE.map(([build, start, end]) => ({ ...build(ctx), start, end }));
  function sceneAt(t) {
    for (const s of scenes) if (t >= s.start && t < s.end) return s;
    return scenes[scenes.length - 1];
  }
  function renderAt(t) {
    const s = sceneAt(t);
    if (motionBlur > 1) {
      const span = shutter / fps;
      stage.setSamples(motionBlur);
      stage.beginFrame();
      for (let k = 0; k < motionBlur; k++) {
        // Sub-samples stay inside the scene that owns this frame, so a shutter never straddles a cut.
        const tk = clamp(t + ((k + 0.5) / motionBlur - 0.5) * span, s.start, s.end - 1e-4);
        s.update(tk);
        stage.renderSample(s.scene, s.camera, tk, s.fx ? s.fx(tk) : {}, t);
      }
      stage.endFrame();
    } else {
      s.update(t);
      stage.render(s.scene, s.camera, t, s.fx ? s.fx(t) : {});
    }
  }
  return { renderAt, stage, scenes, duration: DURATION, setMotionBlur(n) { motionBlur = n; } };
}

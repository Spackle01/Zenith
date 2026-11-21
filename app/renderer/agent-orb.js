(() => {
  'use strict';

  const SIZE = 504, SOURCE_SIZE = 2000, RADIUS = SIZE * 0.41;
  const TAU = Math.PI * 2, TONES = 64;
  const dark = Array.from({ length: TONES }, (_, i) => 'rgba(255,255,255,' + i / (TONES - 1) + ')');
  const light = Array.from({ length: TONES }, (_, i) => 'rgba(15,15,15,' + i / (TONES - 1) + ')');

  // Rebuild the reference as circular primitives. Every point keeps its own position, radius, tone and phase.
  const records = window.ZenithOrbPoints;
  const particles = [];
  for (let i = 0; i < records.length; i += 4) {
    const x = records[i] * (SIZE / SOURCE_SIZE / 4) - SIZE / 2;
    const y = records[i + 1] * (SIZE / SOURCE_SIZE / 4) - SIZE / 2;
    const distance = Math.hypot(x, y) || 1;
    particles.push({
      x, y,
      radius: records[i + 2] * (SIZE / SOURCE_SIZE / 16),
      tone: records[i + 3] * (TONES - 1) / 255,
      radialX: x / distance, radialY: y / distance,
      angle: Math.atan2(y, x),
      ripples: x * 0.043 + y * 0.057,
      phase: (i * 0.61803398875 % 1) * TAU,
      rim: Math.min(1, (distance / (SIZE * 0.35)) ** 3),
    });
  }

  function draw(ctx, time, energy, animate, lightTheme) {
    const palette = lightTheme ? light : dark;
    const groups = Array.from({ length: TONES * 2 }, () => new Path2D());
    const flow = 0.9 + 0.85 * energy;
    for (let i = 0; i < particles.length; i++) {
      const dot = particles[i];
      let x = dot.x, y = dot.y, tone = dot.tone;
      if (animate) {
        const ripple = Math.sin(dot.ripples - time * 1.15);
        const flutter = Math.sin(dot.phase + time * 0.82 + dot.rim * 2);
        const rimWave = Math.sin(dot.angle * 5 - time * 1.5 + dot.ripples * 0.26);
        const push = flow * (0.47 * ripple + dot.rim * (0.98 * rimWave + 0.38 * flutter));
        const curl = flow * (0.31 * ripple + 0.33 * flutter);
        x += dot.radialX * push - dot.radialY * curl;
        y += dot.radialY * push + dot.radialX * curl;
        const glint = (0.5 + 0.5 * Math.cos(dot.angle - time)) ** 6;
        tone *= 1 + (0.025 + energy * 0.025) * ripple + dot.rim * (0.24 * glint - 0.05 + 0.02 * flutter);
      }
      const index = Math.min(TONES - 1, Math.round(tone));
      const group = groups[index * 2 + (i % 2)];
      group.moveTo(x + dot.radius, y);
      group.arc(x, y, dot.radius, 0, TAU);
    }

    // Split equally bright dots across two paths so nearby overlapping particles still build up light.
    ctx.globalCompositeOperation = lightTheme ? 'source-over' : 'lighter';
    for (let tone = 1; tone < TONES; tone++) {
      ctx.fillStyle = palette[tone];
      ctx.fill(groups[tone * 2]);
      ctx.fill(groups[tone * 2 + 1]);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  window.AgentOrb = (element, wake) => {
    const canvas = element.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const label = element.querySelector('.agent-orb-label');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    reduce.addEventListener('change', wake);

    let time = 0, energy = 0, last = 0, style = '', state = '', bloom = '';
    let centerX = 0, centerY = 0, drawnX = 0, drawnY = 0, scale = 1, fieldScale = 1;
    return {
      setVisible(visible) {
        if (element.hidden === !visible) return;
        element.hidden = !visible;
        if (!visible) { last = 0; energy = 0; }
      },
      moving() { return !reduce.matches; },
      hit(x, y) {
        const reach = scale * fieldScale;
        return Math.hypot(x - centerX - drawnX * reach, y - centerY - drawnY * reach) < RADIUS * reach + 4;
      },
      frame(now, next) {
        centerX = next.x;
        centerY = next.y;
        scale = next.scale;
        const placement = 'translate3d(' + next.x.toFixed(2) + 'px,' + next.y.toFixed(2) + 'px,0) scale(' + scale.toFixed(3) + ') translate(-50%,-50%)';
        if (placement !== style) { style = placement; element.style.transform = placement; }
        if (label.textContent !== next.label) label.textContent = next.label;
        // Scale the rendered field around the swarm's center dot without repainting every particle at the transition's frame rate.
        const seedScale = Math.min(1, next.dotRadius / (RADIUS * scale));
        fieldScale = seedScale + (1 - seedScale) * next.expansion;
        const keyframe = fieldScale.toFixed(4) + '|' + next.expansion.toFixed(4);
        if (keyframe !== bloom) {
          bloom = keyframe;
          canvas.style.transform = 'scale(' + fieldScale.toFixed(4) + ')';
          canvas.style.opacity = Math.min(1, next.expansion / 0.12).toFixed(3);
          label.style.opacity = Math.max(0, (next.expansion - 0.58) / 0.42).toFixed(3);
        }

        const ratio = Math.min(2, next.dpr * Math.max(scale, 1));
        const size = Math.round(SIZE * (Math.round(ratio * 4) / 4));
        const animate = !reduce.matches;
        const key = [size, next.light, next.active, next.dragging, animate].join('|');
        if (last && state === key && (!animate || now - last < (next.active ? 40 : 55))) return;
        const dt = last ? Math.min(0.12, (now - last) / 1000) : 0;
        state = key;
        last = now;
        if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;

        if (animate) {
          energy += (Number(next.active) - energy) * (1 - Math.exp(-dt * 2.8));
          time += dt * (0.66 + energy * 0.24);
        } else energy = 0;
        const drift = animate && !next.dragging ? 0.45 + energy : 0;
        drawnX = drift * Math.sin(time * 0.72);
        drawnY = drift * Math.sin(time * 0.48);

        const dpr = size / SIZE;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, size, size);
        ctx.setTransform(dpr, 0, 0, dpr, size / 2, size / 2);
        ctx.translate(drawnX, drawnY);
        draw(ctx, time, energy, animate, next.light);
      },
    };
  };
})();

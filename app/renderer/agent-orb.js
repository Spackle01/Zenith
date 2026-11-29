(() => {
  'use strict';
  const SIZE = 504, RADIUS = SIZE * 0.41, FACE_N = 54, CAM_DIST = 4.35, ORB_R = 128, HIT_R = RADIUS * 0.78;
  const BASE = { speed: 0.4, morph: 0.7, dotScale: 1, glow: 0.55, chroma: 0.65 }, INCOGNITO_DOT_CHROMA = 1;
  const SHADER_INVARIANT = [
    'float disp = (n1 * 0.325 + n2 * 0.060) * morphAmp;',
    'vec3 colPureWhite = vec3(0.99, 0.99, 0.99);',
    'vec3 bloom = (bTight * 0.28 + bMid * 0.36 + bWide * 0.42) * uGlowStrength;',
    'float basePt = uViewportHeight * 0.0072 * uDotScale;',
    'fragColor = vec4(mapped, a);',
  ];
  const W = () => window.ZWASM;
  let geometryCache = null;
  function geometry() {
    if (geometryCache) return geometryCache;
    const raw = W().call('ui.orb.geometry', {});
    const dec = (b64, T) => { const b = W().decode(b64); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };
    return (geometryCache = {
      unitPositions: dec(raw.unit_b64, Float32Array),
      indices: dec(raw.indices_b64, Uint32Array),
      dotPositions: dec(raw.dots_b64, Float32Array),
      dotCount: raw.dot_count,
      numIndices: raw.num_indices,
    });
  }
  const makePerspective = (fov, aspect, near, far) => new Float32Array(W().call('ui.orb.perspective', { fov, aspect, near, far }));
  const makeModelView = (rx, ry, rz, dist) => {
    const r = W().call('ui.orb.model_view', { rx, ry, rz, dist });
    return { mv: new Float32Array(r.mv), nm: new Float32Array(r.nm) };
  };
  function glSetup(canvas) {
    let gl = null;
    try { gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: true, stencil: false, preserveDrawingBuffer: false }); } catch (e) { gl = null; }
    if (!gl || typeof gl.createShader !== 'function') return null;
    const geo = geometry(), plan = W().call('ui.orb.gl_plan', {}), sh = plan.shaders;
    let hdr = !!gl.getExtension('EXT_color_buffer_float') && (!!gl.getExtension('OES_texture_half_float_linear') || true);
    const compile = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s;
    };
    const program = (vs, fs) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;
    };
    let progOccluder, progDots, progBright, progBlur, progComposite;
    try {
      const joined = sh.dotVs + '\n' + sh.compositeFs;
      for (const s of SHADER_INVARIANT) if (!joined.includes(s)) throw new Error('shader contract mismatch'); progOccluder = program(sh.occluderVs, sh.occluderFs);
      progDots = program(sh.dotVs, sh.dotFs); progBright = program(sh.quadVs, sh.brightFs); progBlur = program(sh.quadVs, sh.blurFs); progComposite = program(sh.quadVs, sh.compositeFs);
    } catch (e) { if (typeof console !== 'undefined') console.warn('orb: shaders did not build:', e.message); return null; }
    const loc = (p, names) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, 'u' + n[0].toUpperCase() + n.slice(1))]));
    const uOcc = loc(progOccluder, plan.uniforms.occ), uDot = loc(progDots, plan.uniforms.dot);
    const uBright = loc(progBright, plan.uniforms.bright), uBlur = loc(progBlur, plan.uniforms.blur), uComp = loc(progComposite, plan.uniforms.comp);
    const makeVao = (buf, idxBuf) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      if (idxBuf) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxBuf, gl.STATIC_DRAW); }
      return vao;
    };
    const occVAO = makeVao(geo.unitPositions, geo.indices), dotVAO = makeVao(geo.dotPositions, null), quadVAO = gl.createVertexArray();
    gl.bindVertexArray(null);
    let sceneFBO = null, sceneTex = null, sceneDepth = null, width = 0, height = 0;
    const tiers = [];
    const colorTex = (w, h) => {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return tex;
    };
    const fboOf = (tex) => { const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); return fbo; };
    const build = (w, h) => {
      if (sceneFBO) gl.deleteFramebuffer(sceneFBO); if (sceneTex) gl.deleteTexture(sceneTex); if (sceneDepth) gl.deleteRenderbuffer(sceneDepth);
      while (tiers.length) { const t = tiers.pop(); gl.deleteFramebuffer(t.fboA); gl.deleteFramebuffer(t.fboB); gl.deleteTexture(t.texA); gl.deleteTexture(t.texB); }
      sceneTex = colorTex(w, h); sceneFBO = fboOf(sceneTex); sceneDepth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, sceneDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, sceneDepth);
      let ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      for (const s of plan.tiers) {
        const tw = Math.max(2, Math.floor(w * s)), th = Math.max(2, Math.floor(h * s));
        const texA = colorTex(tw, th), fboA = fboOf(texA); ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        const texB = colorTex(tw, th), fboB = fboOf(texB); ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        tiers.push({ w: tw, h: th, fboA, texA, fboB, texB });
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); return ok;
    };
    const resize = (w, h) => { if (w !== width || h !== height) { width = w; height = h; if (!build(w, h) && hdr) { hdr = false; build(w, h); } } };
    const blur = (src, tier, rad) => {
      gl.viewport(0, 0, tier.w, tier.h);
      for (const [fbo, tex, dx, dy] of [[tier.fboA, src, rad / tier.w, 0], [tier.fboB, tier.texA, 0, rad / tier.h]]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform2f(uBlur.dir, dx, dy); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    };
    const render = (p) => {
      if (gl.isContextLost && gl.isContextLost()) return;
      const proj = new Float32Array(p.proj), mv = new Float32Array(p.mv), nm = new Float32Array(p.nm), [px, py, pz] = p.pointerDir, [hx, hy, hz] = p.hoverDir || [0, 0, 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO); gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.useProgram(progOccluder);
      gl.uniformMatrix4fv(uOcc.projection, false, proj); gl.uniformMatrix4fv(uOcc.modelView, false, mv);
      const [aL, aB, aS, aT] = p.audio || [0, 0, 0, 0];
      gl.uniform1f(uOcc.time, p.time); gl.uniform1f(uOcc.morphAmp, p.morph); gl.uniform3f(uOcc.pointerDir, px, py, pz); gl.uniform1f(uOcc.pointerStrength, p.strength);
      if (uOcc.audio) gl.uniform4f(uOcc.audio, aL, aB, aS, aT);
      gl.bindVertexArray(occVAO); gl.drawElements(gl.TRIANGLES, geo.numIndices, gl.UNSIGNED_INT, 0); gl.disable(gl.CULL_FACE); gl.useProgram(progDots);
      gl.uniformMatrix4fv(uDot.projection, false, proj); gl.uniformMatrix4fv(uDot.modelView, false, mv); gl.uniformMatrix3fv(uDot.normalMatrix, false, nm);
      gl.uniform1f(uDot.time, p.time); gl.uniform1f(uDot.morphAmp, p.morph); gl.uniform1f(uDot.dotScale, p.dotScale); gl.uniform1f(uDot.viewportHeight, height);
      gl.uniform3f(uDot.pointerDir, px, py, pz); gl.uniform1f(uDot.pointerStrength, p.strength); gl.uniform1f(uDot.dotChroma, p.dotChroma || 0);
      gl.uniform3f(uDot.hoverDir, hx, hy, hz); gl.uniform1f(uDot.hoverStrength, p.hoverStrength || 0);
      if (uDot.audio) gl.uniform4f(uDot.audio, aL, aB, aS, aT);
      gl.bindVertexArray(dotVAO); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(true); gl.uniform1i(uDot.pass, 0); gl.drawArrays(gl.POINTS, 0, geo.dotCount);
      gl.depthMask(false); gl.depthFunc(gl.LEQUAL); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1i(uDot.pass, 1); gl.drawArrays(gl.POINTS, 0, geo.dotCount);
      gl.depthMask(true); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(quadVAO); gl.activeTexture(gl.TEXTURE0); gl.useProgram(progBright); gl.uniform1i(uBright.tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tiers[0].fboB); gl.viewport(0, 0, tiers[0].w, tiers[0].h); gl.bindTexture(gl.TEXTURE_2D, sceneTex); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(progBlur); gl.uniform1i(uBlur.tex, 0); for (const [si, di, rad] of plan.blurPasses) blur(tiers[si].texB, tiers[di], rad);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); gl.useProgram(progComposite);
      for (const [unit, tex, uni] of [[gl.TEXTURE0, sceneTex, uComp.scene], [gl.TEXTURE1, tiers[0].texB, uComp.bloomTight], [gl.TEXTURE2, tiers[1].texB, uComp.bloomMid], [gl.TEXTURE3, tiers[2].texB, uComp.bloomWide]]) {
        gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(uni, unit - gl.TEXTURE0);
      }
      gl.uniform1f(uComp.glowStrength, p.glow); gl.uniform1f(uComp.chromaStrength, p.chroma); gl.uniform1f(uComp.ink, p.ink); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
    }; return { gl, resize, render };
  }
  function paint2d(ctx, size, p) {
    const plan = W().call('ui.orb.paint2d', { rx: p.rotX, ry: p.rotY, dotChroma: p.dotChroma || 0, ink: Boolean(p.ink) }), dpr = size / SIZE;
    const groups = plan.bins.map((c) => {
      if (!c || !c.length) return null;
      const g = new Path2D();
      for (let i = 0; i < c.length; i += 2) { g.moveTo(c[i] + 1.5, c[i + 1]); g.arc(c[i], c[i + 1], 1.5, 0, Math.PI * 2); }
      return g;
    }); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, size, size); ctx.setTransform(dpr, 0, 0, dpr, size / 2, size / 2); ctx.globalCompositeOperation = plan.op;
    for (const sh of plan.shifts) { ctx.save(); ctx.translate(sh.dx, 0); ctx.fillStyle = sh.color; for (let l = 1; l < groups.length; l++) if (groups[l]) ctx.fill(groups[l]); ctx.restore(); }
    for (let l = 1; l < groups.length; l++) if (groups[l]) { ctx.fillStyle = plan.colors[l]; ctx.fill(groups[l]); }
    ctx.globalCompositeOperation = 'source-over';
  }
  window.AgentOrb = (element, wake) => {
    const canvas = element.querySelector('canvas'), reduce = matchMedia('(prefers-reduced-motion: reduce)');
    reduce.addEventListener('change', wake);
    let backend = glSetup(canvas), ctx2d = backend ? null : (() => { try { return canvas.getContext('2d'); } catch (e) { return null; } })();
    if (backend) {
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); backend = null; st.last = 0; });
      canvas.addEventListener('webglcontextrestored', () => { backend = glSetup(canvas); st.last = 0; wake(); });
    }
    let poked = 0, centerX = 0, centerY = 0, scale = 1, fieldScale = 1, hoverPt = null;
    let st = { time: 3.1, rotX: 0.24, rotY: -0.32, energy: 0, pulse: 0, dotChroma: 0, ptr: [0, 0], hoverPos: [0, 0], hoverStrength: 0, was: null, wasIncognito: null, last: 0, stateKey: '', style: '', grown: '' };
    return {
      setVisible(v) { if (element.hidden === !v) return; element.hidden = !v; if (!v) { hoverPt = null; Object.assign(st, { last: 0, energy: 0, pulse: 0, hoverStrength: 0, was: null, wasIncognito: null }); } },
      moving: () => !reduce.matches,
      hover(x, y) { hoverPt = (x == null || y == null) ? null : [x, y]; },
      poke(kind) {
        if (element.hidden || reduce.matches) return;
        const at = performance.now(), text = kind === 'delta';
        if (at - poked < (text ? 900 : 250)) return; poked = at; st.pulse = Math.max(st.pulse, text ? 0.5 : kind === 'step' ? 1.2 : 2);
        st.ptr = [(Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6];
      },
      hit: (x, y) => Math.hypot(x - centerX, y - centerY) < HIT_R * (scale * fieldScale) + 4,
      frame(now, next) {
        centerX = next.x; centerY = next.y; scale = next.scale;
        const res = W().call('ui.orb.frame', {
          state: st,
          input: { now, x: next.x, y: next.y, scale: next.scale, dpr: next.dpr, light: Boolean(next.light), active: Boolean(next.active), incognito: Boolean(next.incognito), expansion: next.expansion, growth: next.growth, dotRadius: next.dotRadius, animate: !reduce.matches, hoverX: hoverPt ? hoverPt[0] : null, hoverY: hoverPt ? hoverPt[1] : null, audio: Array.isArray(next.audio) ? next.audio : null },
        }); st = res.state; fieldScale = res.fieldScale; if (res.placement) element.style.transform = res.placement;
        if (res.canvasTransform) { canvas.style.transform = res.canvasTransform; canvas.style.opacity = res.canvasOpacity; }
        if (!res.draw || (!backend && !ctx2d)) return; if (canvas.width !== res.draw.size || canvas.height !== res.draw.size) canvas.width = canvas.height = res.draw.size;
        if (backend) { backend.resize(res.draw.size, res.draw.size); backend.render(res.draw); }
        else paint2d(ctx2d, res.draw.size, res.draw);
      },
    };
  }; window.AgentOrb.geometry = geometry;
  window.AgentOrb.matrices = { makePerspective, makeModelView }; window.AgentOrb.constants = { SIZE, RADIUS, FACE_N, CAM_DIST, BASE, INCOGNITO_DOT_CHROMA, ORB_R, HIT_R };
})();

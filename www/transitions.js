/* Transitions at the cuts of the first video track, shown in the preview. */
(() => {
  const frame = document.getElementById('videoFrame');
  const all = window.vanguardGLTransitions || [];
  const view = Object.assign(document.createElement('canvas'), { className: 'x-gl', hidden: true });
  frame.append(view);
  const gl = view.getContext('webgl', { preserveDrawingBuffer: true });
  const before = document.createElement('canvas'), pen = before.getContext('2d');
  let program = null, chosen = null;
  const select = Object.assign(document.createElement('select'), { className: 'secondary', id: 'transitionSelect' });
  select.append(new Option('Transición: ninguna', ''), ...all.map((item, i) => new Option('Transición: ' + item.n, i)));
  select.onchange = () => { chosen = all[select.value] || null; program = chosen && gl ? build(chosen) : null; if (chosen && !program) select.title = 'No compatible con este equipo'; demo = program ? performance.now() : 0; };
  let demo = 0;
  // Used by the exporter: draws the chosen transition between two pictures.
  window.vanguardTransition = (from, to, progress) => {
    if (!program) return null;
    view.width = to.width; view.height = to.height; gl.viewport(0, 0, to.width, to.height);
    texture(0, from); texture(1, to);
    gl.uniform1f(gl.getUniformLocation(program, 'progress'), progress);
    gl.uniform1f(gl.getUniformLocation(program, 'ratio'), to.width / to.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return view;
  };
  document.querySelector('.timeline-actions')?.append(select);
  function build(item) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(made, s); };
    const made = gl.createProgram();
    shader(gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}');
    shader(gl.FRAGMENT_SHADER, `precision highp float;varying vec2 v;uniform float progress,ratio;uniform sampler2D a,b;
      vec4 getFromColor(vec2 p){return texture2D(a,p);} vec4 getToColor(vec2 p){return texture2D(b,p);}
      ${item.g}
      void main(){gl_FragColor=transition(v);}`);
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) return null;
    gl.useProgram(made);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(made, 'p');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    for (const [name, value] of Object.entries(item.p || {})) {
      const type = item.t[name], where = gl.getUniformLocation(made, name), list = [].concat(value).map(Number);
      const size = Number(type.slice(-1)) || 1;
      gl[`uniform${size}${type === 'int' || type === 'bool' || type.startsWith('i') ? 'i' : 'f'}v`](where, list);
    }
    gl.uniform1i(gl.getUniformLocation(made, 'a'), 0); gl.uniform1i(gl.getUniformLocation(made, 'b'), 1);
    return made;
  }
  const textures = [];
  function texture(unit, source) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, textures[unit] ??= gl.createTexture());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }
  const meter = Object.assign(document.createElement('canvas'), { width: 14, height: 160, className: 'x-meter' });
  document.querySelector('.d-timeline')?.append(meter);
  const paint = meter.getContext('2d'), data = new Float32Array(256);
  function tick() {
    const rate = window.vanguardFps || 30, at = (window.vanguardTimelineFrame ?? 0) / rate;
    const cuts = (window.vanguardTimelineClips?.() || []).slice(1).map(clip => clip.timelineStartFrame / rate);
    const cut = cuts.find(value => at >= value && at < value + 0.7);
    const video = document.getElementById('video');
    const picture = frame.classList.contains('vc-smooth') ? video : frame.querySelector('canvas:not(.x-gl)') || video;
    const width = picture.videoWidth || picture.width, height = picture.videoHeight || picture.height;
    // Choosing a transition plays a one-second sample from black, so it can be seen without a cut.
    if (demo && program && width) {
      const progress = (performance.now() - demo) / 1000;
      const black = Object.assign(document.createElement('canvas'), { width, height });
      black.getContext('2d').fillRect(0, 0, width, height);
      const still = Object.assign(document.createElement('canvas'), { width, height });
      still.getContext('2d').drawImage(picture, 0, 0, width, height);
      view.hidden = progress >= 1;
      if (progress < 1) window.vanguardTransition(black, still, progress); else demo = 0;
      requestAnimationFrame(tick);
      return;
    }
    view.hidden = !(program && cut !== undefined && width && before.width);
    if (cut === undefined && width) {
      // Remember the last picture, to use as the outgoing side of the next cut.
      before.width = width; before.height = height; pen.drawImage(picture, 0, 0);
    } else if (!view.hidden) {
      view.width = width; view.height = height; gl.viewport(0, 0, width, height);
      texture(0, before); texture(1, picture);
      gl.uniform1f(gl.getUniformLocation(program, 'progress'), (at - cut) / 0.7);
      gl.uniform1f(gl.getUniformLocation(program, 'ratio'), width / height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    let peak = 0;
    if (window.vanguardMeter) { window.vanguardMeter.getFloatTimeDomainData(data); for (const value of data) peak = Math.max(peak, Math.abs(value)); }
    paint.clearRect(0, 0, 14, 160);
    const level = Math.min(1, peak) * 160;
    paint.fillStyle = peak > .9 ? '#ff5c50' : '#c8ff3d';
    paint.fillRect(2, 160 - level, 10, level);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();

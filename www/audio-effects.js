/* Project-wide audio effects for the preview, built with Web Audio. */
(() => {
  // name: [group, list of stages]. f: filter, d: drive, e: echo, r: reverb seconds, m: ring modulation, c: compressor.
  const fx = {
    'Graves': ['Tono', [['f', 'lowshelf', 160, 10]]], 'Agudos': ['Tono', [['f', 'highshelf', 4000, 9]]],
    'Brillo': ['Tono', [['f', 'peaking', 6000, 7]]], 'Teléfono': ['Tono', [['f', 'highpass', 500], ['f', 'lowpass', 3000]]],
    'Radio': ['Tono', [['f', 'bandpass', 1500], ['d', 8]]], 'Vinilo': ['Tono', [['f', 'lowpass', 5500], ['f', 'highpass', 90], ['d', 3]]],
    'Lo-fi': ['Tono', [['f', 'lowpass', 2500], ['d', 5]]], 'Distorsión': ['Tono', [['d', 40]]],
    'Robot': ['Voz', [['m', 50]]], 'Megáfono': ['Voz', [['f', 'highpass', 700], ['f', 'lowpass', 4000], ['d', 25]]],
    'Eco': ['Espacio', [['e', 0.28]]], 'Habitación': ['Espacio', [['r', 0.5]]], 'Sala': ['Espacio', [['r', 1.6]]],
    'Catedral': ['Espacio', [['r', 4]]], 'Estadio': ['Espacio', [['e', 0.18], ['r', 2.5]]], 'Bajo el agua': ['Espacio', [['f', 'lowpass', 500], ['r', 1]]],
    'Nivelar volumen': ['Limpiar', [['c', -28]]], 'Quitar zumbido': ['Limpiar', [['f', 'highpass', 110], ['f', 'lowpass', 9000]]],
    'Realzar voz': ['Limpiar', [['f', 'highpass', 90], ['f', 'peaking', 2800, 5], ['c', -20]]],
  };
  const chosen = new Set();
  function stage(ctx, input, [type, a, b, c]) {
    const out = ctx.createGain(), nodes = [out];
    const node = (value) => { nodes.push(value); return value; };
    if (type === 'f') {
      const filter = node(ctx.createBiquadFilter());
      filter.type = a; filter.frequency.value = b; if (c) filter.gain.value = c;
      input.connect(filter).connect(out);
    } else if (type === 'd') {
      const shaper = node(ctx.createWaveShaper());
      shaper.curve = Float32Array.from({ length: 1024 }, (_, i) => Math.tanh((i / 512 - 1) * a) / Math.tanh(a));
      const level = node(ctx.createGain()); level.gain.value = a > 10 ? 0.45 : 0.8;
      input.connect(shaper).connect(level).connect(out);
    } else if (type === 'c') {
      const compressor = node(ctx.createDynamicsCompressor()); compressor.threshold.value = a; compressor.ratio.value = 6;
      const makeup = node(ctx.createGain()); makeup.gain.value = 1.5;
      input.connect(compressor).connect(makeup).connect(out);
    } else if (type === 'm') {
      const ring = node(ctx.createGain()), osc = node(ctx.createOscillator());
      ring.gain.value = 0; osc.frequency.value = a; osc.connect(ring.gain); osc.start();
      input.connect(ring).connect(out);
    } else if (type === 'e') {
      const delay = node(ctx.createDelay(1)), feedback = node(ctx.createGain());
      delay.delayTime.value = a; feedback.gain.value = 0.4;
      input.connect(out); input.connect(delay); delay.connect(feedback).connect(delay); delay.connect(out);
    } else {
      const reverb = node(ctx.createConvolver()), wet = node(ctx.createGain()), length = Math.ceil(ctx.sampleRate * a);
      const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) impulse.getChannelData(ch).forEach((_, i, data) => { data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3; });
      reverb.buffer = impulse; wet.gain.value = 0.6;
      input.connect(out); input.connect(reverb).connect(wet).connect(out);
    }
    return { out, nodes };
  }
  function build(ctx, input, names) {
    let current = input; const nodes = [];
    for (const name of names) for (const step of fx[name][1]) {
      const built = stage(ctx, current, step); current = built.out; nodes.push(...built.nodes);
    }
    current.connect(ctx.destination);
    if (window.vanguardMeter === undefined && ctx.createAnalyser && !(ctx instanceof OfflineAudioContext)) window.vanguardMeter = ctx.createAnalyser();
    if (window.vanguardMeter?.context === ctx) current.connect(window.vanguardMeter);
    return nodes;
  }
  const buses = new Map();
  function wire(ctx) {
    const bus = buses.get(ctx);
    bus.input.disconnect();
    bus.nodes.forEach(node => { node.stop?.(); node.disconnect(); });
    bus.nodes = build(ctx, bus.input, chosen);
  }
  window.vanguardAudioBus = ctx => {
    if (!buses.has(ctx)) { buses.set(ctx, { input: ctx.createGain(), nodes: [] }); wire(ctx); }
    return buses.get(ctx).input;
  };
  window.vanguardBuildEffects = build;

  const host = document.querySelector('.d-details') || document.getElementById('panel-media');
  const tabs = Object.assign(document.createElement('div'), { className: 't-tabs' });
  const panel = document.createElement('div');
  const groups = [...new Set(Object.values(fx).map(item => item[0]))];
  for (const group of groups) {
    const title = Object.assign(document.createElement('h4'), { textContent: group });
    const grid = Object.assign(document.createElement('div'), { className: 'a-grid' });
    for (const name of Object.keys(fx).filter(key => fx[key][0] === group)) {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => {
        chosen.has(name) ? chosen.delete(name) : chosen.add(name);
        button.setAttribute('aria-pressed', String(chosen.has(name)));
        buses.forEach((_, ctx) => wire(ctx));
      };
      grid.append(button);
    }
    panel.append(title, grid);
  }
  panel.hidden = true;
  const basic = [...host.children].filter(child => child.matches('section'));
  for (const [label, effects] of [['Básico', false], ['Efectos de audio', true]]) {
    const tab = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: effects ? '' : 'on' });
    tab.onclick = () => {
      [...tabs.children].forEach(other => other.classList.toggle('on', other === tab));
      panel.hidden = !effects;
      basic.forEach(section => { section.style.display = effects ? 'none' : ''; });
    };
    tabs.append(tab);
  }
  host.append(tabs, panel);
  if (basic[0]) host.insertBefore(tabs, basic[0]);
})();

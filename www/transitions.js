/* Transitions at the cuts of the first video track, shown in the preview. */
(() => {
  const frame = document.getElementById('videoFrame');
  const kinds = { 'Sin transición': '', 'Fundido a negro': 'black', 'Fundido a blanco': 'white', 'Desenfoque': 'blur', 'Zoom': 'zoom', 'Deslizar': 'slide', 'Giro': 'spin' };
  let kind = '';
  const flash = Object.assign(document.createElement('div'), { className: 'x-flash' });
  frame.append(flash);
  const select = Object.assign(document.createElement('select'), { className: 'secondary' });
  for (const [text, value] of Object.entries(kinds)) select.append(new Option('Transición: ' + text, value));
  select.onchange = () => { kind = select.value; };
  document.querySelector('.timeline-actions')?.append(select);
  const meter = Object.assign(document.createElement('canvas'), { width: 14, height: 160, className: 'x-meter' });
  document.querySelector('.d-timeline')?.append(meter);
  const paint = meter.getContext('2d'), data = new Float32Array(256);
  function tick() {
    const rate = window.vanguardFps || 30, at = (window.vanguardTimelineFrame ?? 0) / rate;
    const clips = window.vanguardTimelineClips?.() || [];
    const cuts = clips.slice(1).map(clip => clip.timelineStartFrame / rate);
    const near = kind ? Math.max(0, 1 - Math.min(Infinity, ...cuts.map(cut => Math.abs(cut - at))) / 0.35) : 0;
    const picture = frame.querySelector('canvas') || document.getElementById('video');
    flash.style.background = kind === 'white' ? '#fff' : '#000';
    flash.style.opacity = kind === 'white' || kind === 'black' ? near : 0;
    picture.style.filter = kind === 'blur' && near ? `blur(${near * 14}px)` : '';
    picture.style.transform = !near ? '' : kind === 'zoom' ? `scale(${1 + near * .5})` : kind === 'slide' ? `translateX(${near * 40}%)` : kind === 'spin' ? `rotate(${near * 25}deg) scale(${1 + near * .2})` : '';
    let peak = 0;
    if (window.vanguardMeter) { window.vanguardMeter.getFloatTimeDomainData(data); for (const value of data) peak = Math.max(peak, Math.abs(value)); }
    paint.clearRect(0, 0, 14, 160);
    const height = Math.min(1, peak) * 160;
    paint.fillStyle = peak > .9 ? '#ff5c50' : '#c8ff3d';
    paint.fillRect(2, 160 - height, 10, height);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();

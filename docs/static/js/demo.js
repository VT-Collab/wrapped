/*
 * Interactive demo: contact force during a collision for Rigid, SEA, and
 * Wrapped, with the parameters on sliders. The model is in collision.js, and
 * the layout and text of the demo are in index.html.
 *
 * The controls hold the state: update() reads them, simulates the three
 * robots, and redraws everything. Every id in the demo starts with "cd-".
 */
(function () {
  'use strict';

  const C = window.Collision;
  const NAME = { rigid: 'Rigid', sea: 'SEA', wrapped: 'Wrapped' };
  const COLOR = { rigid: '#333333', sea: '#8b6fae', wrapped: '#ff9900' };
  const D_MAX = 50;     // longest wrap on the thickness slider [mm], as in index.html
  const THUMB = 24;     // width of the thickness slider's thumb [px], as in wrapped.css

  /* Round values from lo to hi, eighteen per decade, for the stiffnesses and k_p. */
  function decades(lo, hi) {
    const steps = [1, 1.1, 1.2, 1.3, 1.5, 1.7, 2, 2.2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9];
    return [0.1, 1, 10, 100]
      .flatMap(power => steps.map(s => +(s * power).toPrecision(2)))
      .filter(x => x >= lo && x <= hi);
  }

  /* The sliders. `paper` is the value in the paper (Section 6.1). A slider
   * has either a range (min, max, step) or a list of values. */
  const SLIDERS = {
    d:        { unit: 'mm', digits: 1 },     // its slider, with the marked minimum, is in index.html
    k_W:      { label: 'Wrap stiffness <i>k<sub>W</sub></i>', unit: 'N/mm', paper: 10, values: decades(1, 100) },
    m_H:      { label: 'Human mass <i>m<sub>H</sub></i>', unit: 'kg', paper: 10, min: 0.6, max: 75, step: 0.2, digits: 1 },
    k_H:      { label: 'Tissue stiffness <i>k<sub>H</sub></i>', unit: 'N/mm', paper: 100, min: 10, max: 150, step: 1, digits: 0 },
    m_A:      { label: 'Actuator mass <i>m<sub>A</sub></i>', unit: 'kg', paper: 2, min: 0.5, max: 20, step: 0.1, digits: 1 },
    m_L:      { label: 'Load mass <i>m<sub>L</sub></i>', unit: 'kg', paper: 3, min: 0.5, max: 20, step: 0.1, digits: 1 },
    b:        { label: 'Damping <i>b</i>', unit: 'N·s/m', paper: 5, min: 0, max: 50, step: 0.5, digits: 1 },
    k_S:      { label: 'SEA spring stiffness <i>k<sub>S</sub></i>', unit: 'N/mm', paper: 10, values: decades(1, 100) },
    v:        { label: 'Speed at contact <i>v</i>', unit: 'm/s', paper: 1, min: 0.1, max: 2, step: 0.05, digits: 2 },
    k_p:      { label: 'Proportional gain <i>k<sub>p</sub></i>', unit: 'N/mm', paper: 5, values: decades(0.5, 50) },
    k_d:      { label: 'Derivative gain <i>k<sub>d</sub></i>', unit: 'N·s/m', paper: 311, min: 0, max: 3000, step: 1, digits: 0 },
    reaction: { label: 'Reference stops', unit: 'ms after contact', paper: 20, min: 0, max: 50, step: 1, digits: 0 }
  };

  const $ = id => document.getElementById('cd-' + id);
  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const newtons = f => f.toFixed(f < 9.95 ? 1 : 0) + ' N';

  let p, res;          // parameters and results of the last simulation
  let axes;            // scales of the last drawing
  let hover = null;    // time under the pointer [s], or null

  /* ---- controls ---- */

  /* Fill each <div data-slider="key"> of index.html with a label, a value, and a slider. */
  function buildSliders() {
    document.querySelectorAll('[data-slider]').forEach(row => {
      const key = row.dataset.slider, s = SLIDERS[key];
      const { min, max, step } = s.values ? { min: 0, max: s.values.length - 1, step: 1 } : s;
      const start = s.values ? s.values.indexOf(s.paper) : s.paper;
      row.insertAdjacentHTML('afterbegin',
        `<label for="cd-${key}">${s.label}</label><output for="cd-${key}" id="cd-${key}-out"></output>
         <input type="range" id="cd-${key}" min="${min}" max="${max}" step="${step}" value="${start}">`);
    });
  }

  /* The value of a slider, in the unit that the page shows. */
  function read(key) {
    const x = +$(key).value, values = SLIDERS[key].values;
    return values ? values[x] : x;
  }

  /* The parameters of the model, in SI units. */
  function readParameters() {
    const p = {
      m_A: read('m_A'), m_L: read('m_L'), b: read('b'), v: read('v'), d: 1e-3 * read('d'),
      k_H: 1e3 * read('k_H'), k_S: 1e3 * read('k_S'), k_W: 1e3 * read('k_W'),
      m_H: $('fixed').checked ? Infinity : read('m_H'),
      k_p: 1e3 * read('k_p'), k_d: read('k_d'),
      reaction_time: $('never').checked ? Infinity : 1e-3 * read('reaction'),
      T: 0.1
    };
    if ($('critical').checked) p.k_d = C.criticalDamping(p);
    return p;
  }

  function showControls() {
    if ($('critical').checked) $('k_d').value = p.k_d;
    $('m_H').disabled = $('fixed').checked;
    $('reaction').disabled = $('never').checked;
    for (const key in SLIDERS) {
      const s = SLIDERS[key], value = key === 'k_d' ? p.k_d : read(key);
      let text = (s.values ? value : value.toFixed(s.digits)) + ' ' + s.unit;
      if ($(key).disabled) text = key === 'm_H' ? 'constrained' : 'never';
      $(key + '-out').textContent = text;
      $(key).setAttribute('aria-valuetext', text);
    }
    $('reset').disabled = [...$('form').querySelectorAll('input')].every(input =>
      input.type === 'range' ? input.value === input.defaultValue : input.checked === input.defaultChecked);
  }

  /* ---- thickness slider: the minimum thickness and what the wrap does ---- */
  function showThickness() {
    const d = read('d'), d_min = 1e3 * C.minThickness(p);       // [mm]
    const thin = d < d_min, off_scale = d_min > D_MAX;
    const width = $('track').clientWidth;
    const x = THUMB / 2 + clamp(d_min / D_MAX, 0, 1) * (width - THUMB);   // where the thumb sits at d_min

    $('thick').classList.toggle('is-thin', thin);
    $('thin').style.width = (off_scale ? width : x) + 'px';
    $('min-tick').style.left = x + 'px';
    $('min-tick').hidden = off_scale;
    $('min-label').textContent = `minimum ${d_min.toFixed(1)} mm${off_scale ? ' →' : ''}`;
    const room = width - $('min-label').offsetWidth;
    $('min-label').style.left = clamp(x - (width - room) / 2, 0, room) + 'px';
    $('too-thin').style.left = x / 2 + 'px';
    $('too-thin').hidden = x <= 150;

    const bottoms_out = res.wrapped.bottoms_out !== null;
    const ms = 1e3 * res.wrapped.bottoms_out, t = ms.toFixed(ms < 1 ? 1 : 0) + ' ms';
    let icon = bottoms_out ? 'bad' : thin ? 'note' : 'good', text;
    if (d === 0) {
      icon = 'note';
      text = 'Without a wrap, Wrapped is the same robot as Rigid.';
    } else if (thin && bottoms_out) {
      text = `<b>Thinner than the minimum:</b> the wrap bottoms out after ${t} (open circle), and the human ` +
             'then feels the rigid robot.';
    } else if (bottoms_out) {
      text = `<b>Thicker than the minimum,</b> but the wrap bottoms out after ${t} (open circle): the ` +
             'minimum assumes that the controller is off, and here it keeps pushing.';
    } else if (thin) {
      text = 'Thinner than the minimum, but the wrap does not bottom out in the time window: the minimum ' +
             'assumes that the controller is off.';
    } else {
      text = 'Thick enough: the wrap does not bottom out in the time window.';
    }
    $('status').className = 'cd-status is-' + icon;
    $('status').innerHTML = ICON[icon] + `<span>${text}</span>`;
  }

  const ICON = {
    good: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#2e7d32"/>
           <path d="M4.6 8.3l2.3 2.3 4.5-4.9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    bad:  `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="#fff" stroke="#c0392b" stroke-width="2.2"/></svg>`,
    note: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="#6b6b6b" stroke-width="1.2"/>
           <path d="M8 7.2v4.2M8 4.6v.4" stroke="#6b6b6b" stroke-width="1.6" stroke-linecap="round"/></svg>`
  };

  /* ---- the plot ---- */

  /* A step of 1, 2, 2.5, or 5 times a power of ten that gives about `count` ticks. */
  function tickStep(range, count) {
    const power = 10 ** Math.floor(Math.log10(range / count));
    return power * [1, 2, 2.5, 5, 10].find(s => s * power >= range / count);
  }

  function drawPlot() {
    const svg = $('svg'), W = svg.clientWidth, narrow = W < 480;
    const stacked = window.matchMedia('(max-width: 820px)').matches;   // one column: a shorter plot
    const H = narrow ? 236 : stacked ? 320 : Math.round(0.75 * W);
    const x0 = narrow ? 54 : 68, x1 = W - (narrow ? 8 : 14);           // edges of the plot area
    const y0 = H - (narrow ? 44 : 52), y1 = narrow ? 8 : 10;
    const size = narrow ? 13.5 : 15, title_size = size + (narrow ? 1 : 1.5);

    // Time runs from just before contact to T, and force from zero. An unstable
    // SEA may leave the plot instead of flattening the other curves.
    const t_min = -0.05 * p.T;
    const others = Math.max(res.rigid.peak, res.wrapped.peak);
    const top = 1.04 * Math.min(Math.max(others, res.sea.peak), 3 * others);
    const step = tickStep(top, narrow ? 4 : 5);
    const f_max = Math.ceil(top / (step / 2)) * (step / 2);
    const X = t => x0 + (t - t_min) / (p.T - t_min) * (x1 - x0);
    const Y = f => y0 - Math.min(f / f_max, 2) * (y0 - y1);
    axes = { X, Y, x0, x1, y0, y1, t_min, sea_off: res.sea.peak > 3 * others };

    // left and bottom spines, ticks, and labels
    let ticks = `M${x0 - 0.5} ${y1}V${y0 + 0.5}H${x1}`, labels = '';
    for (let f = 0; f <= f_max; f += step) {
      const y = Math.round(Y(f)) + 0.5;
      ticks += `M${x0 - 0.5} ${y}h-5`;
      labels += `<text x="${x0 - 9}" y="${y}" dy="0.34em" text-anchor="end">${f.toFixed(step % 1 ? 1 : 0)}</text>`;
    }
    for (let ms = 0; ms <= 1e3 * p.T; ms += 20) {
      const x = Math.round(X(1e-3 * ms)) + 0.5;
      ticks += `M${x} ${y0 + 0.5}v5`;
      labels += `<text x="${x}" y="${y0 + 9}" dy="0.8em" text-anchor="middle">${ms}</text>`;
    }

    // contact force of each robot, which is zero before contact
    const curves = C.ROBOTS.map(robot => {
      const { t, f_H } = res[robot];
      const points = t.map((t_i, i) => `L${X(t_i).toFixed(1)} ${Y(f_H[i]).toFixed(1)}`).join('');
      return `<path d="M${x0} ${y0}${points}" stroke="${COLOR[robot]}"/>`;
    }).join('');

    // the instant at which the wrap bottoms out
    const circle = res.wrapped.bottoms_out === null || p.d === 0 ? '' :
      `<circle cx="${X(res.wrapped.bottoms_out)}" cy="${Y(p.k_W * p.d)}" r="5.5"
        fill="#fff" stroke="${COLOR.wrapped}" stroke-width="2.2"/>`;

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('aria-label', 'Contact force against time after first contact. Peak force: ' +
      C.ROBOTS.map(robot => NAME[robot] + ' ' + newtons(res[robot].peak)).join(', ') + '.');
    svg.innerHTML = `
      <clipPath id="cd-clip"><rect x="${x0}" y="${y1 - 2}" width="${x1 - x0 + 2}" height="${y0 - y1 + 4}"/></clipPath>
      <path d="${ticks}" fill="none" stroke="#222" stroke-width="1.2"/>
      <g font-size="${size}">${labels}</g>
      <g font-size="${title_size}" text-anchor="middle">
        <text x="${(x0 + x1) / 2}" y="${H - 6}">Time after first contact [ms]</text>
        <text transform="translate(${narrow ? 13 : 17} ${(y0 + y1) / 2}) rotate(-90)">Contact force <tspan
          font-style="italic">f<tspan font-size="${0.72 * title_size}" dy="4">H</tspan></tspan><tspan dy="-4"> [N]</tspan></text>
      </g>
      <g clip-path="url(#cd-clip)" fill="none" stroke-width="${narrow ? 2 : 2.4}" stroke-linejoin="round">${curves}</g>
      ${circle}
      <g id="cd-hover"></g>`;
  }

  /* The legend shows the peak forces or, under the pointer, the forces at that time. */
  function showForces() {
    const { X, Y, y0, y1, sea_off } = axes, hovering = hover !== null;
    const n = Math.round(hover / res.rigid.t[1]);           // sample under the pointer
    const x = X(hover);
    let marks = hovering ? `<path d="M${x} ${y1}V${y0}" stroke="#999"/>` : '';
    C.ROBOTS.forEach(robot => {
      const f = hovering ? (res[robot].f_H[n] || 0) : res[robot].peak;    // zero before contact
      $('force-' + robot).textContent = !hovering && robot === 'sea' && sea_off ? 'off scale' : newtons(f);
      if (hovering && Y(f) >= y1) {
        marks += `<circle cx="${x}" cy="${Y(f)}" r="3.5" fill="${COLOR[robot]}" stroke="#fff" stroke-width="1.5"/>`;
      }
    });
    $('legend-title').textContent = hovering ? `Force at ${(1e3 * Math.max(hover, 0)).toFixed(0)} ms` : 'Peak force';
    $('hover').innerHTML = marks;
  }

  function showNote() {
    const notes = [];
    if (p.k_p >= p.k_S) {
      notes.push('A spring in the transmission bounds the gains: with <i>k<sub>p</sub></i> ≥ ' +
                 '<i>k<sub>S</sub></i> the SEA is unstable in free space' +
                 (axes.sea_off ? ', and its force leaves the plot.' : '.'));
    } else if (axes.sea_off) {
      notes.push('The force of the SEA leaves the plot.');
    }
    if ($('fixed').checked && $('never').checked) {
      notes.push('The reference never stops, so the controller keeps pushing on the constrained human.');
    } else if (C.ROBOTS.some(robot => res[robot].t_peak === res[robot].t.at(-1))) {
      const rising = C.ROBOTS.filter(robot => res[robot].t_peak === res[robot].t.at(-1))
        .map(robot => robot === 'sea' ? 'the SEA' : NAME[robot]);
      notes.push(`The force of ${rising.join(' and ')} is still rising at the end of the time window.`);
    }
    $('note').innerHTML = notes.join(' ');
  }

  /* ---- update and events ---- */

  /* Everything that depends on the width of the page. */
  function draw() {
    showThickness();
    drawPlot();
    showForces();
  }

  function update() {
    p = readParameters();
    res = C.simulateAll(p);
    showControls();
    draw();
    showNote();
  }

  function setHover(event) {
    const { x0, x1, t_min } = axes, x = event.clientX - $('svg').getBoundingClientRect().left;
    hover = clamp(t_min + (x - x0) / (x1 - x0) * (p.T - t_min), t_min, p.T);
    showForces();
  }

  function clearHover() {
    hover = null;
    showForces();
  }

  buildSliders();
  update();
  $('form').addEventListener('input', event => {
    if (event.target === $('k_d')) $('critical').checked = false;
    update();
  });
  $('reset').addEventListener('click', () => { $('form').reset(); update(); });
  $('svg').addEventListener('pointermove', setHover);
  $('svg').addEventListener('pointerdown', setHover);
  $('svg').addEventListener('pointerleave', clearHover);
  window.addEventListener('resize', draw);
})();

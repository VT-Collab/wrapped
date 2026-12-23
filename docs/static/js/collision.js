/*
 * Collision model of the paper (Section 3), in SI units.
 *
 * A 1-DoF robot tracks a reference that moves at speed v and strikes a human
 * who is at rest. First contact is at t = 0 and position 0.
 *
 * Parameters p:
 *   m_A   actuator mass [kg]              m_L   load mass [kg]
 *   b     actuator damping [N s/m]        k_H   human tissue stiffness [N/m]
 *   m_H   human mass [kg]; Infinity for a human who is fixed in place
 *   k_S   SEA spring stiffness [N/m]      k_W   wrap stiffness [N/m]
 *   d     wrap thickness [m]              v     speed at first contact [m/s]
 *   k_p   proportional gain, shared by all robots [N/m]
 *   k_d   derivative gain of Rigid and Wrapped [N s/m]; the SEA uses
 *         proportional control
 *   reaction_time   the reference stops this long after first contact [s];
 *                   Infinity for a reference that never stops
 *   T     simulated time after first contact [s]
 */
(function () {
  'use strict';

  var ROBOTS = ['rigid', 'sea', 'wrapped'];

  /* Minimum thickness for the wrap not to bottom out (Section 5.1) [m]. */
  function minThickness(p) {
    var mu = 1 / (1 / (p.m_A + p.m_L) + 1 / p.m_H);   // effective mass of the robot and human
    return p.v * Math.sqrt(mu * p.k_H / (p.k_W * (p.k_W + p.k_H)));
  }

  /* Derivative gain that critically damps the free-space response of Rigid
   * and Wrapped (Section 4.1) [N s/m]. */
  function criticalDamping(p) {
    return Math.max(2 * Math.sqrt(p.k_p * (p.m_A + p.m_L)) - p.b, 0);
  }

  /* Contact force f_H for a compression c = (x_L - x_H)^+. The wrap and tissue
   * act in series until the wrap is fully compressed; after that the tissue
   * alone takes the extra travel. */
  function contactForce(p, robot, c) {
    if (c <= 0) return 0;
    if (robot !== 'wrapped') return p.k_H * c;
    return Math.max(p.k_W * p.k_H / (p.k_W + p.k_H) * c, p.k_H * (c - p.d));
  }

  /* Time derivative of the state [x_A, dx_A, x_L, dx_L, x_H, dx_H]. */
  function dynamics(p, robot, t, s) {
    var x_A = s[0], dx_A = s[1], x_L = s[2], dx_L = s[3], x_H = s[4], dx_H = s[5];

    // Controller on the load position. Before contact the robot moves at v and
    // lags the reference by b v / k_p.
    var x_D = p.b * p.v / p.k_p + p.v * Math.min(t, p.reaction_time);
    var dx_D = t < p.reaction_time ? p.v : 0;
    var k_d = robot === 'sea' ? 0 : p.k_d;
    var f_A = p.k_p * (x_D - x_L) + k_d * (dx_D - dx_L);

    var f_H = contactForce(p, robot, x_L - x_H);
    var ddx_A, ddx_L;
    if (robot === 'sea') {
      var f_S = p.k_S * (x_A - x_L);
      ddx_A = (f_A - p.b * dx_A - f_S) / p.m_A;
      ddx_L = (f_S - f_H) / p.m_L;
    } else {                                   // Rigid and Wrapped have x_L = x_A
      ddx_A = ddx_L = (f_A - f_H - p.b * dx_A) / (p.m_A + p.m_L);
    }
    return [dx_A, ddx_A, dx_L, ddx_L, dx_H, f_H / p.m_H];
  }

  /*
   * Simulate one robot with a fixed-step fourth-order Runge-Kutta method.
   * Returns the time t [s] and contact force f_H [N] every 0.1 ms, with
   *   peak, t_peak   the largest contact force [N] and its time [s]
   *   bottoms_out    time at which the wrap first bottoms out [s], or null
   */
  function simulate(p, robot) {
    var dt = 1e-5, steps = Math.round(p.T / dt);
    var s = [0, p.v, 0, p.v, 0, 0];
    var res = { t: [], f_H: [], peak: 0, t_peak: 0, bottoms_out: null };

    function advance(k, h) { return s.map(function (x, i) { return x + h * k[i]; }); }

    for (var n = 0; n <= steps; n++) {
      var t = n * dt, f_H = contactForce(p, robot, s[2] - s[4]);
      if (f_H > res.peak) { res.peak = f_H; res.t_peak = t; }
      if (robot === 'wrapped' && res.bottoms_out === null && f_H > p.k_W * p.d) res.bottoms_out = t;
      if (n % 10 === 0) { res.t.push(t); res.f_H.push(f_H); }

      var k1 = dynamics(p, robot, t, s);
      var k2 = dynamics(p, robot, t + dt / 2, advance(k1, dt / 2));
      var k3 = dynamics(p, robot, t + dt / 2, advance(k2, dt / 2));
      var k4 = dynamics(p, robot, t + dt, advance(k3, dt));
      s = s.map(function (x, i) { return x + dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6; });
    }
    return res;
  }

  /* Simulate the three robots with the same parameters. */
  function simulateAll(p) {
    var res = {};
    ROBOTS.forEach(function (robot) { res[robot] = simulate(p, robot); });
    return res;
  }

  window.Collision = { ROBOTS: ROBOTS, minThickness: minThickness,
                       criticalDamping: criticalDamping, simulateAll: simulateAll };
})();

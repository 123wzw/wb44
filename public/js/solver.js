export class FluidSolverJS {
    constructor() {
        this.N = 128;
        this.dt = 0.1;
        this.diff = 0.0001;
        this.visc = 0.0;
        this.damping = 0.005;
        this._stats = {
            avgDensity: 0,
            avgVelocity: 0,
            maxVelocity: 0,
            kineticEnergy: 0,
            avgVorticity: 0,
            activeCells: 0
        };
        this.u = null;
        this.v = null;
        this.u_prev = null;
        this.v_prev = null;
        this.dens = null;
        this.dens_prev = null;
        this._stride = 0;
    }

    get isWasm() { return false; }

    init(n) {
        this.N = n;
        this._stride = n + 2;
        const size = this._stride * this._stride;
        this.u = new Float32Array(size);
        this.v = new Float32Array(size);
        this.u_prev = new Float32Array(size);
        this.v_prev = new Float32Array(size);
        this.dens = new Float32Array(size);
        this.dens_prev = new Float32Array(size);
    }

    destroy() {
        this.u = this.v = this.u_prev = this.v_prev = this.dens = this.dens_prev = null;
    }

    setParams(dt, diff, visc) {
        this.dt = dt;
        this.diff = diff;
        this.visc = visc;
    }

    getDt() { return this.dt; }
    getDiff() { return this.diff; }
    getVisc() { return this.visc; }
    getDamping() { return this.damping; }
    getN() { return this.N; }
    getStats() { return this._stats; }

    setDamping(damping) {
        this.damping = damping;
    }

    _setBnd(b, x) {
        const N = this.N;
        const S = this._stride;
        for (let i = 1; i <= N; i++) {
            x[i]           = b === 1 ? -x[S + i] : x[S + i];
            x[(N + 1) * S + i] = b === 1 ? -x[N * S + i] : x[N * S + i];
            x[i * S]       = b === 2 ? -x[i * S + 1] : x[i * S + 1];
            x[i * S + N + 1] = b === 2 ? -x[i * S + N] : x[i * S + N];
        }
        x[0]                 = 0.5 * (x[S] + x[1]);
        x[(N + 1) * S]       = 0.5 * (x[(N + 1) * S + 1] + x[N * S]);
        x[N + 1]             = 0.5 * (x[S + N + 1] + x[N + 1]);
        x[(N + 1) * S + N + 1] = 0.5 * (x[N * S + N + 1] + x[(N + 1) * S + N]);
    }

    _diffuse(b, x, x0, diffRate, dt) {
        const N = this.N;
        const S = this._stride;
        const a = dt * diffRate * N * N;
        if (a < 1e-10) {
            x.set(x0);
            return;
        }
        const invDenom = 1.0 / (1.0 + 4.0 * a);
        for (let k = 0; k < 4; k++) {
            for (let j = 1; j <= N; j++) {
                const jS = j * S;
                for (let i = 1; i <= N; i++) {
                    const idx = jS + i;
                    x[idx] = (x0[idx] + a * (
                        x[idx - 1] + x[idx + 1] +
                        x[idx - S] + x[idx + S]
                    )) * invDenom;
                }
            }
            this._setBnd(b, x);
        }
    }

    _advect(b, d, d0, u, v, dt) {
        const N = this.N;
        const S = this._stride;
        const dt0 = dt * N;
        for (let j = 1; j <= N; j++) {
            const jS = j * S;
            for (let i = 1; i <= N; i++) {
                const idx = jS + i;
                let x = i - dt0 * u[idx];
                let y = j - dt0 * v[idx];

                if (x < 0.5) x = 0.5;
                else if (x > N + 0.5) x = N + 0.5;
                const i0 = x | 0; const i1 = i0 + 1;
                const s1 = x - i0; const s0 = 1.0 - s1;

                if (y < 0.5) y = 0.5;
                else if (y > N + 0.5) y = N + 0.5;
                const j0 = y | 0; const j1 = j0 + 1;
                const t1 = y - j0; const t0 = 1.0 - t1;

                d[idx] =
                    s0 * (t0 * d0[j0 * S + i0] + t1 * d0[j1 * S + i0]) +
                    s1 * (t0 * d0[j0 * S + i1] + t1 * d0[j1 * S + i1]);
            }
        }
        this._setBnd(b, d);
    }

    _project(u, v, p, div) {
        const N = this.N;
        const S = this._stride;
        const h = 1.0 / N;
        for (let j = 1; j <= N; j++) {
            const jS = j * S;
            for (let i = 1; i <= N; i++) {
                const idx = jS + i;
                div[idx] = -0.5 * h * (
                    u[idx + 1] - u[idx - 1] +
                    v[idx + S] - v[idx - S]
                );
                p[idx] = 0.0;
            }
        }
        this._setBnd(0, div);
        this._setBnd(0, p);

        for (let k = 0; k < 4; k++) {
            for (let j = 1; j <= N; j++) {
                const jS = j * S;
                for (let i = 1; i <= N; i++) {
                    const idx = jS + i;
                    p[idx] = (div[idx] +
                        p[idx - 1] + p[idx + 1] +
                        p[idx - S] + p[idx + S]
                    ) * 0.25;
                }
            }
            this._setBnd(0, p);
        }

        const halfN = 0.5 * N;
        for (let j = 1; j <= N; j++) {
            const jS = j * S;
            for (let i = 1; i <= N; i++) {
                const idx = jS + i;
                u[idx] -= halfN * (p[idx + 1] - p[idx - 1]);
                v[idx] -= halfN * (p[idx + S] - p[idx - S]);
            }
        }
        this._setBnd(1, u);
        this._setBnd(2, v);
    }

    addDensity(x, y, amount, radius) {
        const N = this.N;
        const S = this._stride;
        const r2 = radius * radius;
        for (let j = -radius; j <= radius; j++) {
            const py = y + j;
            if (py < 1 || py > N) continue;
            const jS = py * S;
            for (let i = -radius; i <= radius; i++) {
                const px = x + i;
                if (px < 1 || px > N) continue;
                const d2 = i * i + j * j;
                if (d2 <= r2) {
                    const factor = 1.0 - Math.sqrt(d2) / (radius + 1.0);
                    this.dens_prev[jS + px] += amount * factor;
                }
            }
        }
    }

    addVelocity(x, y, amtX, amtY, radius) {
        const N = this.N;
        const S = this._stride;
        const r2 = radius * radius;
        for (let j = -radius; j <= radius; j++) {
            const py = y + j;
            if (py < 1 || py > N) continue;
            const jS = py * S;
            for (let i = -radius; i <= radius; i++) {
                const px = x + i;
                if (px < 1 || px > N) continue;
                const d2 = i * i + j * j;
                if (d2 <= r2) {
                    const factor = 1.0 - Math.sqrt(d2) / (radius + 1.0);
                    this.u_prev[jS + px] += amtX * factor;
                    this.v_prev[jS + px] += amtY * factor;
                }
            }
        }
    }

    step() {
        const S = this._stride;
        const size = S * S;
        const dt = this.dt;

        for (let i = 0; i < size; i++) {
            this.u[i] += dt * this.u_prev[i];
            this.v[i] += dt * this.v_prev[i];
            this.dens[i] += dt * this.dens_prev[i];
        }

        let tmp;

        tmp = this.u_prev; this.u_prev = this.u; this.u = tmp;
        this._diffuse(1, this.u, this.u_prev, this.visc, dt);

        tmp = this.v_prev; this.v_prev = this.v; this.v = tmp;
        this._diffuse(2, this.v, this.v_prev, this.visc, dt);

        this._project(this.u, this.v, this.u_prev, this.v_prev);

        tmp = this.u_prev; this.u_prev = this.u; this.u = tmp;
        this._advect(1, this.u, this.u_prev, this.u_prev, this.v_prev, dt);

        tmp = this.v_prev; this.v_prev = this.v; this.v = tmp;
        this._advect(2, this.v, this.v_prev, this.u_prev, this.v_prev, dt);

        this._project(this.u, this.v, this.u_prev, this.v_prev);

        tmp = this.dens_prev; this.dens_prev = this.dens; this.dens = tmp;
        this._diffuse(0, this.dens, this.dens_prev, this.diff, dt);

        tmp = this.dens_prev; this.dens_prev = this.dens; this.dens = tmp;
        this._advect(0, this.dens, this.dens_prev, this.u, this.v, dt);

        const dens = this.dens;
        const u = this.u;
        const v = this.v;
        const densDecay = 1.0 - this.damping;
        const velDecay = 1.0 - this.damping * 0.5;
        for (let i = 0; i < size; i++) {
            dens[i] *= densDecay;
            u[i] *= velDecay;
            v[i] *= velDecay;
            if (dens[i] > 5.0) dens[i] = 5.0;
            if (u[i] > 50.0) u[i] = 50.0; else if (u[i] < -50.0) u[i] = -50.0;
            if (v[i] > 50.0) v[i] = 50.0; else if (v[i] < -50.0) v[i] = -50.0;
        }

        this.u_prev.fill(0);
        this.v_prev.fill(0);
        this.dens_prev.fill(0);

        this._computeStats();
    }

    _computeStats() {
        const N = this.N;
        const S = this._stride;
        const u = this.u;
        const v = this.v;
        const dens = this.dens;
        const stats = this._stats;

        let sumDens = 0;
        let sumVel = 0;
        let maxVel = 0;
        let sumKE = 0;
        let sumVort = 0;
        let active = 0;

        for (let j = 1; j <= N; j++) {
            const jS = j * S;
            for (let i = 1; i <= N; i++) {
                const idx = jS + i;
                const d = dens[idx];
                const ux = u[idx];
                const vy = v[idx];
                const speed = Math.sqrt(ux * ux + vy * vy);

                sumDens += d;
                sumVel += speed;
                sumKE += d * (ux * ux + vy * vy);
                if (speed > maxVel) maxVel = speed;
                if (d > 0.01) active++;

                const dv_dx = v[idx + 1] - v[idx - 1];
                const du_dy = u[idx + S] - u[idx - S];
                sumVort += dv_dx - du_dy;
            }
        }

        const count = N * N;
        stats.avgDensity = sumDens / count;
        stats.avgVelocity = sumVel / count;
        stats.maxVelocity = maxVel;
        stats.kineticEnergy = sumKE * 0.5 / count;
        stats.avgVorticity = Math.abs(sumVort) / (count * 2.0);
        stats.activeCells = active;
    }

    getDensity() { return this.dens; }
    getVelocityU() { return this.u; }
    getVelocityV() { return this.v; }
    getDataSize() { return this._stride * this._stride; }
}

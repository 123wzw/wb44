import { FluidSolverJS } from './solver.js';
import { FluidRenderer } from './renderer.js';

class FluidSimulation {
    constructor() {
        this.gridSize = 128;
        this.solver = null;
        this.renderer = null;
        this.isWasm = false;
        this.wasmModule = null;

        this._wasmDensView = null;
        this._wasmUView = null;
        this._wasmVView = null;
        this._wasmDensCopy = null;

        this.mouseDown = false;
        this.mouseX = 0;
        this.mouseY = 0;
        this.prevMouseX = 0;
        this.prevMouseY = 0;
        this.forceRadius = 4;
        this.forceScale = 5.0;
        this.densityAmount = 100.0;

        this.running = true;
        this.frameCount = 0;
        this.fps = 0;
        this.lastFpsTime = performance.now();
        this.stepCount = 0;

        this.params = {
            dt: 0.1,
            diff: 0.0001,
            visc: 0.0,
            damping: 0.005
        };

        this._statsTimer = 0;

        this.backendUrl = 'http://localhost:5000';
    }

    async init() {
        this._setupCanvas();
        this._setupRenderer();

        const wasmLoaded = await this._tryLoadWasm();
        if (!wasmLoaded) {
            console.log('WASM not available, using JavaScript fallback solver');
            this.solver = new FluidSolverJS();
            this.solver.init(this.gridSize);
            this.solver.setParams(this.params.dt, this.params.diff, this.params.visc);
            this._updateStatus('JavaScript Solver');
        }

        this._injectDemo();

        this._setupInteraction();
        this._setupUI();
        this._updateParamsUI();
        this._animate();
    }

    _setupCanvas() {
        this.canvas = document.getElementById('fluid-canvas');
        this._resizeCanvas();
        window.addEventListener('resize', () => this._resizeCanvas());
    }

    _resizeCanvas() {
        const container = this.canvas.parentElement;
        const size = Math.max(256, Math.min(container.clientWidth, container.clientHeight));
        this.canvas.width = size;
        this.canvas.height = size;
        this.canvas.style.width = size + 'px';
        this.canvas.style.height = size + 'px';
        if (this.renderer) {
            this.renderer.render();
        }
    }

    _setupRenderer() {
        this.renderer = new FluidRenderer(this.canvas);
    }

    async _tryLoadWasm() {
        try {
            const module = await import('../wasm/fluid_solver.js');
            this.wasmModule = await module.default();
            this.wasmModule._fluid_init(this.gridSize);
            this.wasmModule._fluid_set_params(
                this.params.dt, this.params.diff, this.params.visc
            );
            this.isWasm = true;
            this._updateStatus('WebAssembly Solver');
            this._cacheWasmViews();
            return true;
        } catch (e) {
            return false;
        }
    }

    _cacheWasmViews() {
        if (!this.isWasm) return;
        const mod = this.wasmModule;
        const size = (this.gridSize + 2) * (this.gridSize + 2);
        const densPtr = mod._fluid_get_density();
        const uPtr = mod._fluid_get_velocity_u();
        const vPtr = mod._fluid_get_velocity_v();
        this._wasmDensView = new Float32Array(mod.HEAPF32.buffer, densPtr, size);
        this._wasmUView = new Float32Array(mod.HEAPF32.buffer, uPtr, size);
        this._wasmVView = new Float32Array(mod.HEAPF32.buffer, vPtr, size);
        this._wasmDensCopy = new Float32Array(size);
    }

    _setupInteraction() {
        this.canvas.addEventListener('mousedown', (e) => this._onPointerDown(e));
        this.canvas.addEventListener('mousemove', (e) => this._onPointerMove(e));
        this.canvas.addEventListener('mouseup', () => this._onPointerUp());
        this.canvas.addEventListener('mouseleave', () => this._onPointerUp());

        this.canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            const t = e.touches[0];
            this._onPointerDown(t);
        }, { passive: false });
        this.canvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            const t = e.touches[0];
            this._onPointerMove(t);
        }, { passive: false });
        this.canvas.addEventListener('touchend', () => this._onPointerUp());
    }

    _onPointerDown(e) {
        this.mouseDown = true;
        const rect = this.canvas.getBoundingClientRect();
        this.prevMouseX = this.mouseX = e.clientX - rect.left;
        this.prevMouseY = this.mouseY = e.clientY - rect.top;
        const hint = document.getElementById('canvas-hint');
        if (hint) hint.style.opacity = '0';
    }

    _onPointerMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        this.prevMouseX = this.mouseX;
        this.prevMouseY = this.mouseY;
        this.mouseX = e.clientX - rect.left;
        this.mouseY = e.clientY - rect.top;

        if (this.mouseDown) {
            this._applyForce();
        }
    }

    _onPointerUp() {
        this.mouseDown = false;
    }

    _injectDemo() {
        const N = this.gridSize;
        const cx = N / 2;
        const cy = N / 2;
        const points = [
            { x: cx - 20, y: cy, vx: 30, vy: 0 },
            { x: cx + 20, y: cy, vx: -30, vy: 0 },
            { x: cx, y: cy - 20, vx: 0, vy: 30 },
            { x: cx, y: cy + 20, vx: 0, vy: -30 },
            { x: cx - 15, y: cy - 15, vx: 20, vy: 20 },
            { x: cx + 15, y: cy + 15, vx: -20, vy: -20 },
        ];
        for (const p of points) {
            const gx = Math.floor(p.x) + 1;
            const gy = Math.floor(p.y) + 1;
            if (this.isWasm) {
                this.wasmModule._fluid_add_velocity(gx, gy, p.vx, p.vy, 6);
                this.wasmModule._fluid_add_density(gx, gy, 80, 6);
            } else {
                this.solver.addVelocity(gx, gy, p.vx, p.vy, 6);
                this.solver.addDensity(gx, gy, 80, 6);
            }
        }
    }

    _applyForce() {
        const scaleX = this.gridSize / this.canvas.width;
        const scaleY = this.gridSize / this.canvas.height;

        const gridX = Math.floor(this.mouseX * scaleX) + 1;
        const gridY = Math.floor(this.mouseY * scaleY) + 1;

        const dx = (this.mouseX - this.prevMouseX) * this.forceScale;
        const dy = (this.mouseY - this.prevMouseY) * this.forceScale;

        if (gridX < 1 || gridX > this.gridSize || gridY < 1 || gridY > this.gridSize) return;

        if (this.isWasm) {
            this.wasmModule._fluid_add_velocity(gridX, gridY, dx, dy, this.forceRadius);
            this.wasmModule._fluid_add_density(gridX, gridY, this.densityAmount, this.forceRadius);
        } else {
            this.solver.addVelocity(gridX, gridY, dx, dy, this.forceRadius);
            this.solver.addDensity(gridX, gridY, this.densityAmount, this.forceRadius);
        }
    }

    _setupUI() {
        document.getElementById('btn-reset').addEventListener('click', () => this._reset());
        document.getElementById('btn-pause').addEventListener('click', () => this._togglePause());
        document.getElementById('btn-save').addEventListener('click', () => this._saveParams());
        document.getElementById('btn-load').addEventListener('click', () => this._loadParams());

        const sliders = [
            { id: 'slider-dt', key: 'dt', display: 'val-dt' },
            { id: 'slider-diff', key: 'diff', display: 'val-diff' },
            { id: 'slider-visc', key: 'visc', display: 'val-visc' },
            { id: 'slider-damping', key: 'damping', display: 'val-damping' },
            { id: 'slider-radius', key: 'radius', display: 'val-radius' },
            { id: 'slider-force', key: 'force', display: 'val-force' },
            { id: 'slider-density', key: 'density', display: 'val-density' }
        ];

        sliders.forEach(({ id, key, display }) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', () => {
                const val = parseFloat(el.value);
                document.getElementById(display).textContent = val.toFixed(4);
                if (key === 'dt') { this.params.dt = val; this._applyParams(); }
                else if (key === 'diff') { this.params.diff = val; this._applyParams(); }
                else if (key === 'visc') { this.params.visc = val; this._applyParams(); }
                else if (key === 'damping') { this.params.damping = val; this._applyParams(); }
                else if (key === 'radius') { this.forceRadius = Math.round(val); document.getElementById(display).textContent = this.forceRadius; }
                else if (key === 'force') { this.forceScale = val; }
                else if (key === 'density') { this.densityAmount = val; }
            });
        });

        document.querySelectorAll('input[name="colormap"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                this.renderer.setColormap(parseInt(e.target.value));
            });
        });

        document.getElementById('toggle-velocity').addEventListener('change', (e) => {
            this.renderer.setShowVelocity(e.target.checked);
        });
    }

    _updateParamsUI() {
        document.getElementById('slider-dt').value = this.params.dt;
        document.getElementById('val-dt').textContent = this.params.dt.toFixed(4);
        document.getElementById('slider-diff').value = this.params.diff;
        document.getElementById('val-diff').textContent = this.params.diff.toFixed(4);
        document.getElementById('slider-visc').value = this.params.visc;
        document.getElementById('val-visc').textContent = this.params.visc.toFixed(4);
        document.getElementById('slider-damping').value = this.params.damping;
        document.getElementById('val-damping').textContent = this.params.damping.toFixed(4);
        document.getElementById('slider-radius').value = this.forceRadius;
        document.getElementById('val-radius').textContent = this.forceRadius;
        document.getElementById('slider-force').value = this.forceScale;
        document.getElementById('val-force').textContent = this.forceScale.toFixed(4);
        document.getElementById('slider-density').value = this.densityAmount;
        document.getElementById('val-density').textContent = this.densityAmount.toFixed(4);
    }

    _applyParams() {
        if (this.isWasm) {
            this.wasmModule._fluid_set_params(this.params.dt, this.params.diff, this.params.visc);
        } else {
            this.solver.setParams(this.params.dt, this.params.diff, this.params.visc);
            this.solver.setDamping(this.params.damping);
        }
    }

    _reset() {
        if (this.isWasm) {
            this.wasmModule._fluid_destroy();
            this.wasmModule._fluid_init(this.gridSize);
            this.wasmModule._fluid_set_params(this.params.dt, this.params.diff, this.params.visc);
            this._cacheWasmViews();
        } else {
            this.solver.destroy();
            this.solver.init(this.gridSize);
            this.solver.setParams(this.params.dt, this.params.diff, this.params.visc);
        }
        this.stepCount = 0;
        document.getElementById('step-count').textContent = '0';
    }

    _togglePause() {
        this.running = !this.running;
        document.getElementById('btn-pause').textContent = this.running ? '⏸ 暂停' : '▶ 继续';
    }

    async _saveParams() {
        const data = {
            grid_size: this.gridSize,
            dt: this.params.dt,
            diff: this.params.diff,
            visc: this.params.visc,
            damping: this.params.damping,
            force_radius: this.forceRadius,
            force_scale: this.forceScale,
            density_amount: this.densityAmount,
            colormap: this.renderer.colormapMode,
            show_velocity: this.renderer.showVelocity
        };

        try {
            const resp = await fetch(`${this.backendUrl}/api/parameters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await resp.json();
            this._showToast(result.message || '参数已保存');
        } catch (e) {
            const saved = JSON.parse(localStorage.getItem('fluid_params') || '[]');
            saved.push({ ...data, timestamp: Date.now() });
            localStorage.setItem('fluid_params', JSON.stringify(saved));
            this._showToast('参数已保存到本地（后端不可用）');
        }
    }

    async _loadParams() {
        try {
            const resp = await fetch(`${this.backendUrl}/api/parameters`);
            const data = await resp.json();
            if (data && data.dt !== undefined) {
                this._applyLoadedParams(data);
                this._showToast('参数已从服务器加载');
                return;
            }
        } catch (e) { }

        const saved = JSON.parse(localStorage.getItem('fluid_params') || '[]');
        if (saved.length > 0) {
            this._applyLoadedParams(saved[saved.length - 1]);
            this._showToast('参数已从本地加载');
        } else {
            this._showToast('无已保存的参数');
        }
    }

    _applyLoadedParams(data) {
        if (data.dt !== undefined) this.params.dt = data.dt;
        if (data.diff !== undefined) this.params.diff = data.diff;
        if (data.visc !== undefined) this.params.visc = data.visc;
        if (data.damping !== undefined) this.params.damping = data.damping;
        if (data.force_radius !== undefined) this.forceRadius = data.force_radius;
        if (data.force_scale !== undefined) this.forceScale = data.force_scale;
        if (data.density_amount !== undefined) this.densityAmount = data.density_amount;
        if (data.colormap !== undefined) {
            this.renderer.setColormap(data.colormap);
            const radios = document.querySelectorAll('input[name="colormap"]');
            radios.forEach(r => { r.checked = parseInt(r.value) === data.colormap; });
        }
        if (data.show_velocity !== undefined) {
            this.renderer.setShowVelocity(data.show_velocity);
            document.getElementById('toggle-velocity').checked = data.show_velocity;
        }
        this._applyParams();
        this._updateParamsUI();
    }

    _showToast(msg) {
        const toast = document.getElementById('toast');
        toast.textContent = msg;
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 2500);
    }

    _updateStatus(text) {
        const el = document.getElementById('solver-status');
        if (el) el.textContent = text;
    }

    _step() {
        if (this.isWasm) {
            this.wasmModule._fluid_step();
        } else {
            this.solver.step();
        }
        this.stepCount++;
    }

    _updateTextures() {
        if (this.isWasm) {
            const densView = this._wasmDensView;
            const uView = this._wasmUView;
            const vView = this._wasmVView;

            this._wasmDensCopy.set(densView);
            this.renderer.updateDensity(this._wasmDensCopy, this.gridSize);
            this.renderer.updateVelocity(uView, vView, this.gridSize);
        } else {
            this.renderer.updateDensity(this.solver.getDensity(), this.gridSize);
            this.renderer.updateVelocity(this.solver.getVelocityU(), this.solver.getVelocityV(), this.gridSize);
        }
    }

    _updateDashboard() {
        const stats = this.isWasm ? this._computeWasmStats() : this.solver.getStats();
        if (!stats) return;

        document.getElementById('stat-avg-density').textContent = stats.avgDensity.toFixed(3);
        document.getElementById('stat-avg-vel').textContent = stats.avgVelocity.toFixed(3);
        document.getElementById('stat-max-vel').textContent = stats.maxVelocity.toFixed(2);
        document.getElementById('stat-ke').textContent = stats.kineticEnergy.toFixed(2);
        document.getElementById('stat-vort').textContent = stats.avgVorticity.toFixed(3);
        document.getElementById('stat-active').textContent = stats.activeCells;

        const gaugeDensity = document.getElementById('gauge-density-fill');
        const gaugeVel = document.getElementById('gauge-vel-fill');
        const gaugeKE = document.getElementById('gauge-ke-fill');
        const gaugeVort = document.getElementById('gauge-vort-fill');

        if (gaugeDensity) gaugeDensity.style.width = Math.min(stats.avgDensity / 2.0 * 100, 100) + '%';
        if (gaugeVel) gaugeVel.style.width = Math.min(stats.avgVelocity / 10.0 * 100, 100) + '%';
        if (gaugeKE) gaugeKE.style.width = Math.min(stats.kineticEnergy / 50.0 * 100, 100) + '%';
        if (gaugeVort) gaugeVort.style.width = Math.min(stats.avgVorticity / 2.0 * 100, 100) + '%';
    }

    _computeWasmStats() {
        if (!this.isWasm) return null;
        const N = this.gridSize;
        const S = N + 2;
        const u = this._wasmUView;
        const v = this._wasmVView;
        const dens = this._wasmDensView;

        let sumDens = 0, sumVel = 0, maxVel = 0, sumKE = 0, sumVort = 0, active = 0;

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
        return {
            avgDensity: sumDens / count,
            avgVelocity: sumVel / count,
            maxVelocity: maxVel,
            kineticEnergy: sumKE * 0.5 / count,
            avgVorticity: Math.abs(sumVort) / (count * 2.0),
            activeCells: active
        };
    }

    _animate() {
        requestAnimationFrame(() => this._animate());

        if (!this.running) return;

        this._step();
        this._updateTextures();
        this.renderer.render();

        this.frameCount++;
        this._statsTimer++;
        if (this._statsTimer >= 6) {
            this._statsTimer = 0;
            this._updateDashboard();
        }

        const now = performance.now();
        if (now - this.lastFpsTime >= 1000) {
            this.fps = this.frameCount;
            this.frameCount = 0;
            this.lastFpsTime = now;
            document.getElementById('fps-display').textContent = this.fps;
            document.getElementById('step-count').textContent = this.stepCount;
        }
    }
}

const app = new FluidSimulation();
app.init();

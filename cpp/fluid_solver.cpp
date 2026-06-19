#include <cmath>
#include <cstring>
#include <emscripten.h>

static int N = 128;
static int S = 130;
static float dt = 0.1f;
static float diff = 0.0001f;
static float visc = 0.0f;
static float damping = 0.005f;

static float *u = nullptr, *v = nullptr;
static float *u_prev = nullptr, *v_prev = nullptr;
static float *dens = nullptr, *dens_prev = nullptr;

#define IX(i, j) ((i) + (S) * (j))

static void set_bnd(int b, float *x) {
    for (int i = 1; i <= N; i++) {
        x[IX(0, i)]     = b == 1 ? -x[IX(1, i)] : x[IX(1, i)];
        x[IX(N + 1, i)] = b == 1 ? -x[IX(N, i)] : x[IX(N, i)];
        x[IX(i, 0)]     = b == 2 ? -x[IX(i, 1)] : x[IX(i, 1)];
        x[IX(i, N + 1)] = b == 2 ? -x[IX(i, N)] : x[IX(i, N)];
    }
    x[IX(0, 0)]         = 0.5f * (x[IX(1, 0)] + x[IX(0, 1)]);
    x[IX(0, N + 1)]     = 0.5f * (x[IX(1, N + 1)] + x[IX(0, N)]);
    x[IX(N + 1, 0)]     = 0.5f * (x[IX(N, 0)] + x[IX(N + 1, 1)]);
    x[IX(N + 1, N + 1)] = 0.5f * (x[IX(N, N + 1)] + x[IX(N + 1, N)]);
}

static void diffuse(int b, float *x, float *x0, float diff_rate, float dt_val) {
    float a = dt_val * diff_rate * N * N;
    if (a < 1e-10f) {
        memcpy(x, x0, sizeof(float) * S * S);
        return;
    }
    float inv_denom = 1.0f / (1.0f + 4.0f * a);
    for (int k = 0; k < 4; k++) {
        for (int j = 1; j <= N; j++) {
            int jS = j * S;
            for (int i = 1; i <= N; i++) {
                int idx = jS + i;
                x[idx] = (x0[idx] + a * (
                    x[idx - 1] + x[idx + 1] +
                    x[idx - S] + x[idx + S]
                )) * inv_denom;
            }
        }
        set_bnd(b, x);
    }
}

static void advect(int b, float *d, float *d0, float *u_field, float *v_field, float dt_val) {
    float dt0 = dt_val * N;
    for (int j = 1; j <= N; j++) {
        int jS = j * S;
        for (int i = 1; i <= N; i++) {
            int idx = jS + i;
            float x = i - dt0 * u_field[idx];
            float y = j - dt0 * v_field[idx];

            if (x < 0.5f) x = 0.5f;
            else if (x > N + 0.5f) x = N + 0.5f;
            int i0 = (int)x; int i1 = i0 + 1;
            float s1 = x - i0; float s0 = 1.0f - s1;

            if (y < 0.5f) y = 0.5f;
            else if (y > N + 0.5f) y = N + 0.5f;
            int j0 = (int)y; int j1 = j0 + 1;
            float t1 = y - j0; float t0 = 1.0f - t1;

            d[idx] = s0 * (t0 * d0[j0 * S + i0] + t1 * d0[j1 * S + i0]) +
                      s1 * (t0 * d0[j0 * S + i1] + t1 * d0[j1 * S + i1]);
        }
    }
    set_bnd(b, d);
}

static void project(float *u_field, float *v_field, float *p, float *div_f) {
    float h = 1.0f / N;
    for (int j = 1; j <= N; j++) {
        int jS = j * S;
        for (int i = 1; i <= N; i++) {
            int idx = jS + i;
            div_f[idx] = -0.5f * h * (
                u_field[idx + 1] - u_field[idx - 1] +
                v_field[idx + S] - v_field[idx - S]
            );
            p[idx] = 0.0f;
        }
    }
    set_bnd(0, div_f);
    set_bnd(0, p);

    for (int k = 0; k < 4; k++) {
        for (int j = 1; j <= N; j++) {
            int jS = j * S;
            for (int i = 1; i <= N; i++) {
                int idx = jS + i;
                p[idx] = (div_f[idx] +
                    p[idx - 1] + p[idx + 1] +
                    p[idx - S] + p[idx + S]
                ) * 0.25f;
            }
        }
        set_bnd(0, p);
    }

    float half_n = 0.5f * N;
    for (int j = 1; j <= N; j++) {
        int jS = j * S;
        for (int i = 1; i <= N; i++) {
            int idx = jS + i;
            u_field[idx] -= half_n * (p[idx + 1] - p[idx - 1]);
            v_field[idx] -= half_n * (p[idx + S] - p[idx - S]);
        }
    }
    set_bnd(1, u_field);
    set_bnd(2, v_field);
}

extern "C" {

EMSCRIPTEN_KEEPALIVE
void fluid_init(int grid_size) {
    N = grid_size;
    S = N + 2;
    int size = S * S;

    u        = new float[size]();
    v        = new float[size]();
    u_prev   = new float[size]();
    v_prev   = new float[size]();
    dens     = new float[size]();
    dens_prev= new float[size]();
}

EMSCRIPTEN_KEEPALIVE
void fluid_destroy() {
    delete[] u; delete[] v;
    delete[] u_prev; delete[] v_prev;
    delete[] dens; delete[] dens_prev;
    u = v = u_prev = v_prev = dens = dens_prev = nullptr;
}

EMSCRIPTEN_KEEPALIVE
void fluid_set_params(float dt_val, float diff_val, float visc_val) {
    dt = dt_val;
    diff = diff_val;
    visc = visc_val;
}

EMSCRIPTEN_KEEPALIVE
float fluid_get_dt() { return dt; }
EMSCRIPTEN_KEEPALIVE
float fluid_get_diff() { return diff; }
EMSCRIPTEN_KEEPALIVE
float fluid_get_visc() { return visc; }
EMSCRIPTEN_KEEPALIVE
float fluid_get_damping() { return damping; }
EMSCRIPTEN_KEEPALIVE
void fluid_set_damping(float d) { damping = d; }
EMSCRIPTEN_KEEPALIVE
int fluid_get_n() { return N; }

EMSCRIPTEN_KEEPALIVE
void fluid_add_density(int x, int y, float amount, int radius) {
    if (!dens_prev) return;
    int r2 = radius * radius;
    for (int j = -radius; j <= radius; j++) {
        int py = y + j;
        if (py < 1 || py > N) continue;
        for (int i = -radius; i <= radius; i++) {
            int px = x + i;
            if (px < 1 || px > N) continue;
            int d2 = i * i + j * j;
            if (d2 <= r2) {
                float factor = 1.0f - sqrtf((float)d2) / (radius + 1.0f);
                dens_prev[IX(px, py)] += amount * factor;
            }
        }
    }
}

EMSCRIPTEN_KEEPALIVE
void fluid_add_velocity(int x, int y, float amt_x, float amt_y, int radius) {
    if (!u_prev) return;
    int r2 = radius * radius;
    for (int j = -radius; j <= radius; j++) {
        int py = y + j;
        if (py < 1 || py > N) continue;
        for (int i = -radius; i <= radius; i++) {
            int px = x + i;
            if (px < 1 || px > N) continue;
            int d2 = i * i + j * j;
            if (d2 <= r2) {
                float factor = 1.0f - sqrtf((float)d2) / (radius + 1.0f);
                u_prev[IX(px, py)] += amt_x * factor;
                v_prev[IX(px, py)] += amt_y * factor;
            }
        }
    }
}

EMSCRIPTEN_KEEPALIVE
void fluid_step() {
    int size = S * S;
    float inv_dt = dt;

    for (int i = 0; i < size; i++) {
        u[i] += inv_dt * u_prev[i];
        v[i] += inv_dt * v_prev[i];
        dens[i] += inv_dt * dens_prev[i];
    }

    float *tmp;

    tmp = u_prev; u_prev = u; u = tmp;
    diffuse(1, u, u_prev, visc, dt);

    tmp = v_prev; v_prev = v; v = tmp;
    diffuse(2, v, v_prev, visc, dt);

    project(u, v, u_prev, v_prev);

    tmp = u_prev; u_prev = u; u = tmp;
    advect(1, u, u_prev, u_prev, v_prev, dt);

    tmp = v_prev; v_prev = v; v = tmp;
    advect(2, v, v_prev, u_prev, v_prev, dt);

    project(u, v, u_prev, v_prev);

    tmp = dens_prev; dens_prev = dens; dens = tmp;
    diffuse(0, dens, dens_prev, diff, dt);

    tmp = dens_prev; dens_prev = dens; dens = tmp;
    advect(0, dens, dens_prev, u, v, dt);

    float dens_decay = 1.0f - damping;
    float vel_decay = 1.0f - damping * 0.5f;
    for (int i = 0; i < size; i++) {
        dens[i] *= dens_decay;
        u[i] *= vel_decay;
        v[i] *= vel_decay;
        if (dens[i] > 5.0f) dens[i] = 5.0f;
        if (u[i] > 50.0f) u[i] = 50.0f;
        else if (u[i] < -50.0f) u[i] = -50.0f;
        if (v[i] > 50.0f) v[i] = 50.0f;
        else if (v[i] < -50.0f) v[i] = -50.0f;
    }

    memset(u_prev, 0, sizeof(float) * size);
    memset(v_prev, 0, sizeof(float) * size);
    memset(dens_prev, 0, sizeof(float) * size);
}

EMSCRIPTEN_KEEPALIVE
float* fluid_get_density() { return dens; }

EMSCRIPTEN_KEEPALIVE
float* fluid_get_velocity_u() { return u; }

EMSCRIPTEN_KEEPALIVE
float* fluid_get_velocity_v() { return v; }

EMSCRIPTEN_KEEPALIVE
int fluid_get_data_size() { return S * S; }

}

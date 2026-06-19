export class FluidRenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.gl = canvas.getContext('webgl2', {
            alpha: false,
            antialias: false,
            preserveDrawingBuffer: false
        });
        if (!this.gl) {
            throw new Error('WebGL2 not supported');
        }
        this.densityTexture = null;
        this.velocityTexture = null;
        this.program = null;
        this.showVelocity = false;
        this.colormapMode = 0;
        this._velocityBuffer = null;
        this._uniforms = {};
        this._init();
    }

    _init() {
        const gl = this.gl;
        gl.getExtension('EXT_color_buffer_float');

        const vertSrc = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
}`;

        const fragSrc = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_density;
uniform sampler2D u_velocity;
uniform int u_colormap;
uniform bool u_showVelocity;
uniform float u_velocityScale;
uniform vec2 u_resolution;

vec3 inferno(float t) {
    const vec3 c0 = vec3(0.000, 0.000, 0.015);
    const vec3 c1 = vec3(0.082, 0.012, 0.285);
    const vec3 c2 = vec3(0.305, 0.036, 0.538);
    const vec3 c3 = vec3(0.568, 0.147, 0.407);
    const vec3 c4 = vec3(0.815, 0.310, 0.236);
    const vec3 c5 = vec3(0.971, 0.555, 0.060);
    const vec3 c6 = vec3(0.988, 0.818, 0.190);
    const vec3 c7 = vec3(0.996, 0.978, 0.644);

    t = clamp(t, 0.0, 1.0);
    float s = t * 7.0;
    int i = int(floor(s));
    float f = fract(s);

    vec3 c;
    if (i == 0) c = mix(c0, c1, f);
    else if (i == 1) c = mix(c1, c2, f);
    else if (i == 2) c = mix(c2, c3, f);
    else if (i == 3) c = mix(c3, c4, f);
    else if (i == 4) c = mix(c4, c5, f);
    else if (i == 5) c = mix(c5, c6, f);
    else c = mix(c6, c7, f);

    return c;
}

vec3 plasma(float t) {
    const vec3 c0 = vec3(0.050, 0.030, 0.530);
    const vec3 c1 = vec3(0.275, 0.006, 0.653);
    const vec3 c2 = vec3(0.510, 0.007, 0.640);
    const vec3 c3 = vec3(0.727, 0.084, 0.494);
    const vec3 c4 = vec3(0.886, 0.260, 0.262);
    const vec3 c5 = vec3(0.965, 0.500, 0.075);
    const vec3 c6 = vec3(0.940, 0.755, 0.012);
    const vec3 c7 = vec3(0.935, 0.990, 0.285);

    t = clamp(t, 0.0, 1.0);
    float s = t * 7.0;
    int i = int(floor(s));
    float f = fract(s);

    vec3 c;
    if (i == 0) c = mix(c0, c1, f);
    else if (i == 1) c = mix(c1, c2, f);
    else if (i == 2) c = mix(c2, c3, f);
    else if (i == 3) c = mix(c3, c4, f);
    else if (i == 4) c = mix(c4, c5, f);
    else if (i == 5) c = mix(c5, c6, f);
    else c = mix(c6, c7, f);

    return c;
}

vec3 ocean(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 deep = vec3(0.0, 0.02, 0.12);
    vec3 mid  = vec3(0.0, 0.15, 0.45);
    vec3 surf = vec3(0.1, 0.55, 0.75);
    vec3 foam = vec3(0.7, 0.95, 1.0);

    if (t < 0.33) return mix(deep, mid, t / 0.33);
    if (t < 0.66) return mix(mid, surf, (t - 0.33) / 0.33);
    return mix(surf, foam, (t - 0.66) / 0.34);
}

vec3 thermal(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 cold  = vec3(0.0, 0.0, 0.3);
    vec3 cool  = vec3(0.0, 0.4, 0.8);
    vec3 warm  = vec3(0.9, 0.7, 0.0);
    vec3 hot   = vec3(1.0, 0.15, 0.0);
    vec3 white = vec3(1.0, 1.0, 0.9);

    if (t < 0.25) return mix(cold, cool, t / 0.25);
    if (t < 0.50) return mix(cool, warm, (t - 0.25) / 0.25);
    if (t < 0.75) return mix(warm, hot, (t - 0.50) / 0.25);
    return mix(hot, white, (t - 0.75) / 0.25);
}

vec3 velocityToColor(vec2 vel) {
    float speed = length(vel);
    float angle = atan(vel.y, vel.x) / 6.28318 + 0.5;
    float intensity = clamp(speed * u_velocityScale, 0.0, 1.0);

    float r = 0.5 + 0.5 * cos(6.28318 * (angle + 0.0));
    float g = 0.5 + 0.5 * cos(6.28318 * (angle + 0.33));
    float b = 0.5 + 0.5 * cos(6.28318 * (angle + 0.67));

    return vec3(r, g, b) * intensity;
}

void main() {
    vec2 uv = v_uv;
    uv.y = 1.0 - uv.y;

    float density = texture(u_density, uv).r;

    vec2 velocity = texture(u_velocity, uv).rg;

    vec3 color;

    if (u_showVelocity) {
        color = velocityToColor(velocity);
        float d = clamp(density * 0.3, 0.0, 1.0);
        color += vec3(d * 0.1, d * 0.05, d * 0.15);
    } else {
        float d = clamp(density, 0.0, 1.0);
        if (u_colormap == 0) color = inferno(d);
        else if (u_colormap == 1) color = plasma(d);
        else if (u_colormap == 2) color = ocean(d);
        else color = thermal(d);

        float speed = length(velocity);
        float glow = clamp(speed * 0.05, 0.0, 0.15);
        color += vec3(glow * 0.3, glow * 0.5, glow * 0.8);
    }

    color = pow(color, vec3(1.0 / 2.2));

    fragColor = vec4(color, 1.0);
}`;

        this.program = this._createProgram(gl, vertSrc, fragSrc);

        this._cacheUniforms();

        const positions = new Float32Array([
            -1, -1,  1, -1,  -1, 1,
            -1,  1,  1, -1,   1, 1
        ]);

        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);

        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

        const posLoc = gl.getAttribLocation(this.program, 'a_position');
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

        this.vao = vao;
        this._initTextures(128);

        gl.bindVertexArray(null);
    }

    _cacheUniforms() {
        const gl = this.gl;
        const prog = this.program;
        this._uniforms = {
            density: gl.getUniformLocation(prog, 'u_density'),
            velocity: gl.getUniformLocation(prog, 'u_velocity'),
            colormap: gl.getUniformLocation(prog, 'u_colormap'),
            showVelocity: gl.getUniformLocation(prog, 'u_showVelocity'),
            velocityScale: gl.getUniformLocation(prog, 'u_velocityScale'),
            resolution: gl.getUniformLocation(prog, 'u_resolution')
        };
    }

    _createProgram(gl, vertSrc, fragSrc) {
        const vs = gl.createShader(gl.VERTEX_SHADER);
        gl.shaderSource(vs, vertSrc);
        gl.compileShader(vs);
        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
            console.error('Vertex shader error:', gl.getShaderInfoLog(vs));
        }

        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(fs, fragSrc);
        gl.compileShader(fs);
        if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
            console.error('Fragment shader error:', gl.getShaderInfoLog(fs));
        }

        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.error('Program link error:', gl.getProgramInfoLog(prog));
        }

        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return prog;
    }

    _initTextures(gridSize) {
        const gl = this.gl;
        const size = gridSize + 2;

        if (this.densityTexture) gl.deleteTexture(this.densityTexture);
        if (this.velocityTexture) gl.deleteTexture(this.velocityTexture);

        this.densityTexture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.densityTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, size, size, 0, gl.RED, gl.FLOAT, null);

        this.velocityTexture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.velocityTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, size, size, 0, gl.RG, gl.FLOAT, null);

        this._velocityBuffer = new Float32Array(size * size * 2);
        this._densityBuffer = new Float32Array(size * size);

        this.gridSize = gridSize;
    }

    resize(gridSize) {
        if (gridSize !== this.gridSize) {
            this._initTextures(gridSize);
        }
    }

    updateDensity(densityData, gridSize) {
        const gl = this.gl;
        const size = gridSize + 2;

        if (gridSize !== this.gridSize) {
            this._initTextures(gridSize);
        }

        gl.bindTexture(gl.TEXTURE_2D, this.densityTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RED, gl.FLOAT, densityData);
    }

    updateVelocity(uData, vData, gridSize) {
        const gl = this.gl;
        const size = gridSize + 2;

        if (gridSize !== this.gridSize) {
            this._initTextures(gridSize);
        }

        const combined = this._velocityBuffer;
        const total = size * size;
        for (let idx = 0; idx < total; idx++) {
            combined[idx * 2]     = uData[idx];
            combined[idx * 2 + 1] = vData[idx];
        }

        gl.bindTexture(gl.TEXTURE_2D, this.velocityTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RG, gl.FLOAT, combined);
    }

    render() {
        const gl = this.gl;
        const u = this._uniforms;

        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.useProgram(this.program);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.densityTexture);
        gl.uniform1i(u.density, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.velocityTexture);
        gl.uniform1i(u.velocity, 1);

        gl.uniform1i(u.colormap, this.colormapMode);
        gl.uniform1i(u.showVelocity, this.showVelocity ? 1 : 0);
        gl.uniform1f(u.velocityScale, 5.0);
        gl.uniform2f(u.resolution, this.canvas.width, this.canvas.height);

        gl.bindVertexArray(this.vao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindVertexArray(null);
    }

    setColormap(mode) {
        this.colormapMode = mode;
    }

    setShowVelocity(show) {
        this.showVelocity = show;
    }

    destroy() {
        const gl = this.gl;
        if (this.densityTexture) gl.deleteTexture(this.densityTexture);
        if (this.velocityTexture) gl.deleteTexture(this.velocityTexture);
        if (this.program) gl.deleteProgram(this.program);
        if (this.vao) gl.deleteVertexArray(this.vao);
        this._velocityBuffer = null;
        this._densityBuffer = null;
    }
}

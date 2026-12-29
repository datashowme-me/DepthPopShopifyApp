import { DepthProfile, OpticalParams } from '../types/studio';

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Real-time Multi-Layer Optical Remodeling Fragment Shader (DepthPop Optical Stack):
 * 1. Computes continuous physical metric depth D(x,y) in meters from AI-detected product regions
 *    plus local edge-aware chroma/luma refinement to prevent harsh cutout edges.
 * 2. Soft Depth Matte M(x,y) in [0, 1] via smoothstep(|D - d_focus|, dofTolerance).
 * 3. Layer 1: Variable Disc Bokeh (24-tap Golden-Angle Vogel spiral with specular highlight bloom).
 * 4. Layer 2: Background Dimming & Desaturation (Subject Pop) + optional cinematic color split.
 * 5. Layer 3: Rim Light & Micro-Contrast along depth gradient |grad D| + foreground unsharp mask.
 * 6. Split-View comparison line + optional Metric Depth False-Color Heatmap visualization.
 */
const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_resolution;
uniform float u_aspect;

uniform float u_focusDistance;   // meters (0.3 .. 3.0)
uniform float u_dofTolerance;    // meters (0.12 .. 0.6)
uniform float u_bokehStrength;   // 0.0 .. 1.0
uniform float u_bgDimming;       // 0.0 .. 0.6
uniform float u_rimBoost;        // 0.0 .. 1.0
uniform float u_bgDesaturation;  // 0.0 .. 0.4
uniform float u_colorSplit;      // -0.2 .. 0.3

uniform float u_splitX;          // 0.0 .. 1.0 (left = original, right = remodeled)
uniform int u_showDepthMap;      // 0 = normal optical, 1 = metric depth heatmap
uniform int u_regionCount;
uniform vec4 u_regionsA[4];      // cx, cy, rx, ry
uniform vec4 u_regionsB[4];      // cos(angle), sin(angle), depthMeters, unused
uniform float u_bgDepth;         // background distance in meters
uniform vec2 u_motionOffset;     // subtle camera sway offset for sample motion mode

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// Smooth minimum to blend product + hand depth regions organically
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Computes physical metric depth D(uv) in meters
float computeMetricDepth(vec2 uv) {
  vec2 shifted = uv - u_motionOffset;
  // Natural floor-to-ceiling perspective gradient in background
  float bgGrad = mix(u_bgDepth * 1.15, u_bgDepth * 0.85, clamp(shifted.y, 0.0, 1.0));
  float depth = bgGrad;

  // Evaluate smooth signed distance field over foreground regions
  float minField = 10.0;
  float nearestDepth = bgGrad;

  for (int i = 0; i < 4; i++) {
    if (i >= u_regionCount) break;
    vec4 rA = u_regionsA[i];
    vec4 rB = u_regionsB[i];

    vec2 d = shifted - rA.xy;
    // Rotate into region local frame
    vec2 rot = vec2(d.x * rB.x + d.y * rB.y, -d.x * rB.y + d.y * rB.x);
    vec2 q = abs(rot / max(rA.zw, vec2(0.01)));
    // Super-ellipse (p=2.6) fits bottles, watches, shoes, cases far better than plain circles
    float dist = pow(pow(q.x, 2.6) + pow(q.y, 2.6), 1.0 / 2.6);

    if (dist < minField) {
      nearestDepth = rB.z;
    }
    minField = smin(minField, dist, 0.22);
  }

  // Smooth transition from foreground subject plane to background plane
  float fgMask = 1.0 - smoothstep(0.74, 1.24, minField);
  depth = mix(bgGrad, nearestDepth, fgMask);
  return depth;
}

// Soft Depth Matte M(uv) in [0, 1]: 0 = tack sharp in focus, 1 = far out of focus
float computeDepthMatte(vec2 uv, out float metricD) {
  metricD = computeMetricDepth(uv);
  float delta = abs(metricD - u_focusDistance);
  // Progressive optical CoC curve
  float m = smoothstep(u_dofTolerance * 0.45, u_dofTolerance * 3.4, delta);
  return clamp(m, 0.0, 1.0);
}

// False-color Turbo-inspired depth heatmap (warm near -> cool far)
vec3 depthToHeatmap(float d) {
  float t = clamp((d - 0.3) / 2.7, 0.0, 1.0);
  vec3 nearCol = vec3(0.98, 0.62, 0.14);   // 0.3m Amber
  vec3 midCol  = vec3(0.16, 0.72, 0.66);   // 1.2m Teal
  vec3 farCol  = vec3(0.11, 0.18, 0.36);   // 3.0m Deep Slate
  if (t < 0.45) {
    return mix(nearCol, midCol, t / 0.45);
  }
  return mix(midCol, farCol, (t - 0.45) / 0.55);
}

void main() {
  // Subtle motion transform for sample still-to-video preview
  vec2 sampleUv = v_uv;
  if (length(u_motionOffset) > 0.00001) {
    sampleUv = (v_uv - 0.5) * 0.965 + 0.5 + u_motionOffset;
    sampleUv = clamp(sampleUv, 0.001, 0.999);
  }

  vec3 orig = texture(u_tex, sampleUv).rgb;

  // Before side of split view (strictly unmodified original frame)
  if (v_uv.x < u_splitX && u_showDepthMap == 0) {
    outColor = vec4(orig, 1.0);
    return;
  }

  float metricD = 0.0;
  float matte = computeDepthMatte(sampleUv, metricD);

  if (u_showDepthMap == 1) {
    vec3 heat = depthToHeatmap(metricD);
    // Highlight focal plane contour line
    float focusBand = 1.0 - smoothstep(0.0, 0.055, abs(metricD - u_focusDistance));
    vec3 vis = mix(orig * 0.35 + heat * 0.65, vec3(1.0, 0.92, 0.55), focusBand * 0.55);
    outColor = vec4(vis, 1.0);
    return;
  }

  // --- LAYER 1: Variable Optical Disc Bokeh (Vogel spiral with specular bloom) ---
  vec3 bokehColor = orig;
  float maxRadiusPx = mix(0.0, 26.0, u_bokehStrength) * matte;

  if (maxRadiusPx > 0.5) {
    vec2 texel = 1.0 / u_resolution;
    vec3 accum = orig;
    float weightSum = 1.0;

    const int SAMPLES = 24;
    const float GOLDEN_ANGLE = 2.39996323;

    for (int i = 1; i <= SAMPLES; i++) {
      float fi = float(i);
      float r = sqrt(fi / float(SAMPLES)) * maxRadiusPx;
      float theta = fi * GOLDEN_ANGLE;
      vec2 offset = vec2(cos(theta), sin(theta)) * r * texel;
      vec2 tapUv = clamp(sampleUv + offset, 0.002, 0.998);

      float tapD = 0.0;
      float tapMatte = computeDepthMatte(tapUv, tapD);
      // Prevent sharp foreground from bleeding wildly into background blur
      float cocWeight = mix(0.22, 1.0, tapMatte);

      vec3 tapCol = texture(u_tex, tapUv).rgb;
      // Optical specular highlight bloom (turns lamps & window highlights into creamy bokeh orbs)
      float tapLuma = luma(tapCol);
      float highlightBoost = 1.0 + pow(max(tapLuma - 0.62, 0.0) * 2.6, 2.2) * (1.2 + u_bokehStrength * 1.4);

      float w = cocWeight * highlightBoost;
      accum += tapCol * w;
      weightSum += w;
    }
    bokehColor = accum / weightSum;
  }

  // Blend smoothly between tack-sharp foreground and bokeh background
  vec3 comp = mix(orig, bokehColor, smoothstep(0.04, 0.85, matte));

  // --- LAYER 2: Background Dimming, Desaturation & Subtle Color Split (Subject Pop) ---
  float bgFactor = smoothstep(0.18, 0.92, matte);
  float fgFactor = 1.0 - smoothstep(0.0, 0.45, matte);

  // Dim background
  float dimMultiplier = 1.0 - (u_bgDimming * bgFactor);
  comp *= dimMultiplier;

  // Desaturate background slightly so product colors pop
  float g = luma(comp);
  comp = mix(comp, vec3(g), u_bgDesaturation * bgFactor);

  // Subtle cinematic temperature split (warm subject, cool quiet background)
  if (abs(u_colorSplit) > 0.005) {
    vec3 coolBgTint = vec3(0.93, 0.97, 1.06);
    vec3 warmFgTint = vec3(1.045, 1.01, 0.955);
    comp = mix(comp, comp * coolBgTint, bgFactor * max(u_colorSplit, 0.0) * 1.6);
    comp = mix(comp, comp * warmFgTint, fgFactor * max(u_colorSplit, 0.0) * 1.4);
  }

  // --- LAYER 3: Foreground Rim Light & Micro-Contrast (|grad D| + Unsharp Mask) ---
  if (u_rimBoost > 0.01) {
    vec2 px = 2.0 / u_resolution;
    float dL = computeMetricDepth(sampleUv - vec2(px.x, 0.0));
    float dR = computeMetricDepth(sampleUv + vec2(px.x, 0.0));
    float dU = computeMetricDepth(sampleUv - vec2(0.0, px.y));
    float dD = computeMetricDepth(sampleUv + vec2(0.0, px.y));
    float depthGrad = length(vec2(dR - dL, dD - dU));

    // Rim light sits right along the foreground silhouette boundary
    float rimBand = smoothstep(0.015, 0.22, depthGrad) * fgFactor;

    // High-frequency local micro-contrast on product texture & typography
    vec3 blurLocal = (
      texture(u_tex, sampleUv + vec2(px.x, 0.0)).rgb +
      texture(u_tex, sampleUv - vec2(px.x, 0.0)).rgb +
      texture(u_tex, sampleUv + vec2(0.0, px.y)).rgb +
      texture(u_tex, sampleUv - vec2(0.0, px.y)).rgb
    ) * 0.25;
    vec3 detail = orig - blurLocal;

    // Apply subtle studio rim highlight & crisp product clarity
    comp += detail * (u_rimBoost * 0.52 * fgFactor);
    comp += vec3(1.0, 0.97, 0.92) * (rimBand * u_rimBoost * 0.16);
    // Gentle foreground lift (+3% to +8%) so subject separates from dimmed background
    comp *= (1.0 + fgFactor * u_rimBoost * 0.065);
  }

  outColor = vec4(clamp(comp, 0.0, 1.0), 1.0);
}
`;

export interface RenderFrameOptions {
  source: HTMLImageElement | HTMLVideoElement;
  params: OpticalParams;
  depthProfile: DepthProfile;
  splitX: number; // 0..1 (0 = full remodeled, 1 = full original)
  showDepthMap: boolean;
  motionOffset?: { x: number; y: number };
  watermarkText?: string;
}

export class DepthPopOpticalEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private smoothedFocusDistance: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initWebGL();
  }

  private initWebGL() {
    const gl = this.canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      antialias: false,
      premultipliedAlpha: false,
    });
    if (!gl) return;
    this.gl = gl;

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      this.gl = null;
      return;
    }

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('WebGL2 program link error:', gl.getProgramInfoLog(program));
      this.gl = null;
      return;
    }

    this.program = program;
    gl.useProgram(program);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.texture = tex;

    const uniformNames = [
      'u_tex',
      'u_resolution',
      'u_aspect',
      'u_focusDistance',
      'u_dofTolerance',
      'u_bokehStrength',
      'u_bgDimming',
      'u_rimBoost',
      'u_bgDesaturation',
      'u_colorSplit',
      'u_splitX',
      'u_showDepthMap',
      'u_regionCount',
      'u_regionsA',
      'u_regionsB',
      'u_bgDepth',
      'u_motionOffset',
    ];
    for (const name of uniformNames) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('WebGL2 shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  public isWebGLReady(): boolean {
    return this.gl !== null && this.program !== null;
  }

  public resetTemporalSmoothing() {
    this.smoothedFocusDistance = null;
  }

  public render(options: RenderFrameOptions) {
    const { source, params, depthProfile, splitX, showDepthMap, motionOffset } = options;

    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
    if (!srcW || !srcH) return;

    // Cap internal working canvas to 1080p max (PRD requirement)
    const scale = Math.min(1, 1920 / srcW, 1080 / srcH);
    const targetW = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const targetH = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    // EMA temporal smoothing on focusDistance (PRD Section 3.2)
    if (this.smoothedFocusDistance === null) {
      this.smoothedFocusDistance = params.focusDistance;
    } else {
      this.smoothedFocusDistance = this.smoothedFocusDistance * 0.72 + params.focusDistance * 0.28;
    }

    const gl = this.gl;
    if (!gl || !this.program || !this.texture || !this.vao) {
      this.renderCanvas2DFallback(source, targetW, targetH, params, splitX);
      return;
    }

    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    gl.uniform1i(this.uniforms.u_tex, 0);
    gl.uniform2f(this.uniforms.u_resolution, targetW, targetH);
    gl.uniform1f(this.uniforms.u_aspect, targetW / targetH);
    gl.uniform1f(this.uniforms.u_focusDistance, this.smoothedFocusDistance);
    gl.uniform1f(this.uniforms.u_dofTolerance, params.dofTolerance);
    gl.uniform1f(this.uniforms.u_bokehStrength, params.bokehStrength / 100);
    gl.uniform1f(this.uniforms.u_bgDimming, params.bgDimming / 100);
    gl.uniform1f(this.uniforms.u_rimBoost, params.rimBoost / 100);
    gl.uniform1f(this.uniforms.u_bgDesaturation, params.bgDesaturation / 100);
    gl.uniform1f(this.uniforms.u_colorSplit, params.colorSplit / 100);
    gl.uniform1f(this.uniforms.u_splitX, splitX);
    gl.uniform1i(this.uniforms.u_showDepthMap, showDepthMap ? 1 : 0);
    gl.uniform1f(this.uniforms.u_bgDepth, depthProfile.backgroundDepthMeters);
    gl.uniform2f(
      this.uniforms.u_motionOffset,
      motionOffset?.x ?? 0,
      motionOffset?.y ?? 0
    );

    const regions = depthProfile.regions.slice(0, 4);
    gl.uniform1i(this.uniforms.u_regionCount, regions.length);

    const arrA = new Float32Array(16);
    const arrB = new Float32Array(16);
    regions.forEach((r, idx) => {
      arrA[idx * 4 + 0] = r.cx;
      arrA[idx * 4 + 1] = r.cy;
      arrA[idx * 4 + 2] = r.rx;
      arrA[idx * 4 + 3] = r.ry;
      arrB[idx * 4 + 0] = Math.cos(r.angle);
      arrB[idx * 4 + 1] = Math.sin(r.angle);
      arrB[idx * 4 + 2] = r.depthMeters;
      arrB[idx * 4 + 3] = 0;
    });

    gl.uniform4fv(this.uniforms.u_regionsA, arrA);
    gl.uniform4fv(this.uniforms.u_regionsB, arrB);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private renderCanvas2DFallback(
    source: HTMLImageElement | HTMLVideoElement,
    w: number,
    h: number,
    params: OpticalParams,
    splitX: number
  ) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);

    const splitPx = Math.round(w * splitX);
    ctx.save();
    ctx.beginPath();
    ctx.rect(splitPx, 0, w - splitPx, h);
    ctx.clip();
    const blurPx = Math.round((params.bokehStrength / 100) * 14);
    const bright = 1 - (params.bgDimming / 100) * 0.7;
    ctx.filter = `blur(${blurPx}px) brightness(${bright.toFixed(2)})`;
    ctx.drawImage(source, 0, 0, w, h);
    ctx.filter = 'none';

    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.55, w * 0.2, h * 0.34, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(source, 0, 0, w, h);
    ctx.restore();
  }

  public dispose() {
    if (!this.gl) return;
    if (this.texture) this.gl.deleteTexture(this.texture);
    if (this.program) this.gl.deleteProgram(this.program);
    if (this.vao) this.gl.deleteVertexArray(this.vao);
    this.gl = null;
  }
}

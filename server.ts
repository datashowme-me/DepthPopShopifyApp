import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createShopifyRouter, handleShopifyWebhook } from './server/shopify.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

// Shopify Embedded App CSP header when loaded inside Shopify Admin iframe
app.use((req, res, next) => {
  const shop = typeof req.query.shop === 'string' ? req.query.shop : '';
  if (/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(shop)) {
    res.setHeader(
      'Content-Security-Policy',
      `frame-ancestors https://${shop} https://admin.shopify.com;`
    );
  }
  next();
});

// Mount Shopify GDPR & Lifecycle Webhooks with raw body BEFORE express.json() for exact HMAC verification
app.post(
  '/api/shopify/webhooks',
  express.raw({ type: 'application/json', limit: '2mb' }),
  handleShopifyWebhook
);

app.use(express.json({ limit: '10mb' }));
app.use('/api/shopify', createShopifyRouter());

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const DEPTH_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    subjectName: {
      type: 'string',
      description: 'Concise Chinese name of the closest prominent foreground product or subject.',
    },
    subjectCategory: {
      type: 'string',
      description: 'Product category in Chinese (e.g. 美妆护肤, 腕表首饰, 鞋服穿戴, 消费电子, 食品饮品, 人物口播).',
    },
    focusDistanceMeters: {
      type: 'number',
      description: 'Estimated metric distance in meters from camera lens to primary foreground product (0.3 to 3.0).',
    },
    backgroundDepthMeters: {
      type: 'number',
      description: 'Estimated metric distance in meters from camera lens to main background plane (1.2 to 6.0).',
    },
    recommendedPreset: {
      type: 'string',
      enum: ['clean_studio', 'cinematic_warm', 'macro_focus'],
      description: 'Best optical preset for this DTC e-commerce scene.',
    },
    lightingNote: {
      type: 'string',
      description: 'One concise Chinese sentence (under 45 chars) explaining the optical depth separation and recommended focus lock.',
    },
    regions: {
      type: 'array',
      description: '1 to 4 normalized ellipses covering the primary foreground product and any holding hand in the foreground plane.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          cx: { type: 'number', description: 'Center X normalized 0.0 to 1.0' },
          cy: { type: 'number', description: 'Center Y normalized 0.0 to 1.0' },
          rx: { type: 'number', description: 'Horizontal half-width radius normalized 0.04 to 0.45' },
          ry: { type: 'number', description: 'Vertical half-height radius normalized 0.04 to 0.48' },
          angle: { type: 'number', description: 'Rotation in radians between -1.57 and 1.57' },
          depthMeters: { type: 'number', description: 'Estimated depth in meters (0.3 to 2.5)' },
        },
        required: ['label', 'cx', 'cy', 'rx', 'ry', 'angle', 'depthMeters'],
      },
    },
  },
  required: [
    'subjectName',
    'subjectCategory',
    'focusDistanceMeters',
    'backgroundDepthMeters',
    'recommendedPreset',
    'lightingNote',
    'regions',
  ],
};

app.post('/api/analyze-depth', async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body ?? {};
    if (typeof imageBase64 !== 'string' || imageBase64.length < 100 || imageBase64.length > 8_000_000) {
      res.status(400).json({ error: '无效的图像帧数据，请重新截取视频画面。' });
      return;
    }

    const allowedMime = mimeType === 'image/png' || mimeType === 'image/webp' ? mimeType : 'image/jpeg';

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a precision optical metric depth estimator for DTC e-commerce product videos (DepthPop Studio). ' +
        'Unlike portrait-only segmenters, you MUST prioritize physical handheld or tabletop products (skincare bottles, watches, shoes, earbuds, packaging) AND the hand holding them as the primary foreground plane (0.3m–0.9m), separating them cleanly from room/desk backgrounds. ' +
        'Return accurate normalized coordinates (0.0 to 1.0, origin top-left) so the real-time optical shader locks crisp focus onto the product silhouette while applying creamy bokeh to the background.',
      input: [
        {
          type: 'image',
          mime_type: allowedMime,
          data: imageBase64,
        },
        {
          type: 'text',
          text:
            'Analyze this video keyframe. Identify the closest prominent product/foreground subject and any hand holding it, estimate metric camera distance in meters, provide 1 to 4 tight normalized elliptical regions covering the foreground subject, and recommend the best optical preset.',
        },
      ],
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: DEPTH_ANALYSIS_SCHEMA,
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'AI 景深分析未返回有效结果，请重试。' });
      return;
    }

    const parsed = JSON.parse(raw);

    const clamp = (val: number, min: number, max: number) =>
      Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : min;

    const regions = Array.isArray(parsed.regions) && parsed.regions.length > 0
      ? parsed.regions.slice(0, 4).map((r: Record<string, unknown>) => ({
          label: typeof r.label === 'string' ? r.label.slice(0, 40) : '主体前景',
          cx: clamp(Number(r.cx), 0.05, 0.95),
          cy: clamp(Number(r.cy), 0.05, 0.95),
          rx: clamp(Number(r.rx), 0.04, 0.45),
          ry: clamp(Number(r.ry), 0.04, 0.48),
          angle: clamp(Number(r.angle), -1.57, 1.57),
          depthMeters: clamp(Number(r.depthMeters), 0.3, 3.0),
        }))
      : [
          {
            label: '核心产品',
            cx: 0.5,
            cy: 0.5,
            rx: 0.18,
            ry: 0.28,
            angle: 0,
            depthMeters: 0.48,
          },
        ];

    const validPresets = new Set(['clean_studio', 'cinematic_warm', 'macro_focus']);
    const recommendedPreset = validPresets.has(parsed.recommendedPreset)
      ? parsed.recommendedPreset
      : 'clean_studio';

    res.json({
      subjectName: typeof parsed.subjectName === 'string' ? parsed.subjectName.slice(0, 60) : '前景主体',
      subjectCategory: typeof parsed.subjectCategory === 'string' ? parsed.subjectCategory.slice(0, 30) : '商品展示',
      focusDistanceMeters: clamp(Number(parsed.focusDistanceMeters), 0.3, 3.0),
      backgroundDepthMeters: clamp(Number(parsed.backgroundDepthMeters), 1.2, 6.0),
      recommendedPreset,
      lightingNote:
        typeof parsed.lightingNote === 'string'
          ? parsed.lightingNote.slice(0, 120)
          : '已锁定前景商品物理焦平面，背景应用渐进式大光圈散景。',
      regions,
    });
  } catch (error) {
    console.error('Depth analysis error:', error);
    const message = error instanceof Error ? error.message : 'AI 景深分析服务暂时不可用';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DepthPop Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

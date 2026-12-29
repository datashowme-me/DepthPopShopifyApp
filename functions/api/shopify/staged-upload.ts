import {
  Env,
  PagesContext,
  exchangeForAdminToken,
  jsonResponse,
  shopifyAdminGraphQL,
  verifyShopifySessionToken,
} from '../../lib/shopifyEdge.ts';

const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const STAGED_UPLOAD_MUTATION = `#graphql
  mutation DepthPopStagedUpload($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters {
          name
          value
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export async function onRequestPost(context: PagesContext<Env>): Promise<Response> {
  const { env, request } = context;

  let session;
  try {
    session = await verifyShopifySessionToken(request, env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Shopify 会话校验失败。' },
      401
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      filename?: unknown;
      mimeType?: unknown;
      fileSize?: unknown;
    } | null;

    const filename = body?.filename;
    const mimeType = body?.mimeType;
    const fileSize = body?.fileSize;

    const isVideo = typeof mimeType === 'string' && ALLOWED_VIDEO_MIMES.has(mimeType);
    const isImage = typeof mimeType === 'string' && ALLOWED_IMAGE_MIMES.has(mimeType);
    const maxBytes = isImage ? 20 * 1024 * 1024 : 200 * 1024 * 1024;

    if (
      typeof filename !== 'string' ||
      filename.length < 1 ||
      filename.length > 120 ||
      (!isVideo && !isImage) ||
      typeof fileSize !== 'number' ||
      !Number.isFinite(fileSize) ||
      fileSize < 1 ||
      fileSize > maxBytes
    ) {
      return jsonResponse(
        { error: isImage ? '图片上传参数无效或超过 20MB 限制。' : '视频上传参数无效或超过 200MB 限制。' },
        400
      );
    }

    const accessToken = await exchangeForAdminToken(session.shop, session.sessionToken, env);
    const data = await shopifyAdminGraphQL<{
      stagedUploadsCreate: {
        stagedTargets: {
          url: string;
          resourceUrl: string;
          parameters: { name: string; value: string }[];
        }[];
        userErrors: { message: string }[];
      };
    }>(session.shop, accessToken, STAGED_UPLOAD_MUTATION, {
      input: [
        {
          resource: isImage ? 'IMAGE' : 'VIDEO',
          filename: filename.replace(/[^a-zA-Z0-9._-]/g, '_'),
          mimeType,
          fileSize: String(Math.round(fileSize)),
          httpMethod: 'POST',
        },
      ],
    });

    const userErrors = data.stagedUploadsCreate.userErrors;
    if (userErrors && userErrors.length > 0) {
      return jsonResponse({ error: userErrors[0].message }, 400);
    }

    const target = data.stagedUploadsCreate.stagedTargets[0];
    if (!target) {
      return jsonResponse({ error: 'Shopify 未返回 Staged Upload 目标地址。' }, 502);
    }

    return jsonResponse({ target });
  } catch (err) {
    console.error('Shopify staged-upload error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : '创建 Shopify 视频直传凭证失败。' },
      502
    );
  }
}

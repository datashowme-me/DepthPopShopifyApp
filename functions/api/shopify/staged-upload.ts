import {
  Env,
  PagesContext,
  exchangeForAdminToken,
  jsonResponse,
  shopifyAdminGraphQL,
  verifyShopifySessionToken,
} from '../../lib/shopifyEdge.ts';

const ALLOWED_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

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

    if (
      typeof filename !== 'string' ||
      filename.length < 1 ||
      filename.length > 120 ||
      typeof mimeType !== 'string' ||
      !ALLOWED_MIMES.has(mimeType) ||
      typeof fileSize !== 'number' ||
      !Number.isFinite(fileSize) ||
      fileSize < 1 ||
      fileSize > 200 * 1024 * 1024
    ) {
      return jsonResponse({ error: '视频上传参数无效或超过 200MB 限制。' }, 400);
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
          resource: 'VIDEO',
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

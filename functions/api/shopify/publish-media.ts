import {
  Env,
  PagesContext,
  SHOPIFY_PRODUCT_GID_RE,
  exchangeForAdminToken,
  isAllowedStagedResourceUrl,
  jsonResponse,
  shopifyAdminGraphQL,
  verifyShopifySessionToken,
} from '../../lib/shopifyEdge.ts';

const ATTACH_VIDEO_MUTATION = `#graphql
  mutation DepthPopAttachVideo($productId: ID!, $media: [CreateMediaInput!]!) {
    productCreateMedia(productId: $productId, media: $media) {
      media {
        id
        status
        mediaContentType
      }
      mediaUserErrors {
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
      productId?: unknown;
      resourceUrl?: unknown;
      alt?: unknown;
      mediaContentType?: unknown;
    } | null;

    const productId = body?.productId;
    const resourceUrl = body?.resourceUrl;
    const alt = body?.alt;
    const mediaContentType = body?.mediaContentType === 'IMAGE' ? 'IMAGE' : 'VIDEO';

    if (typeof productId !== 'string' || !SHOPIFY_PRODUCT_GID_RE.test(productId)) {
      return jsonResponse({ error: '无效的 Shopify 商品 GID。' }, 400);
    }
    if (typeof resourceUrl !== 'string' || !isAllowedStagedResourceUrl(resourceUrl)) {
      return jsonResponse({ error: '无效的 Shopify Staged Upload 资源地址。' }, 400);
    }

    const safeAlt =
      typeof alt === 'string' && alt.trim().length > 0
        ? alt.trim().slice(0, 120)
        : mediaContentType === 'IMAGE'
        ? 'DepthPop Optical Remodeled Product Image'
        : 'DepthPop Optical Remodeled Product Video';

    const accessToken = await exchangeForAdminToken(session.shop, session.sessionToken, env);
    const data = await shopifyAdminGraphQL<{
      productCreateMedia: {
        media: { id: string; status: string }[];
        mediaUserErrors: { message: string }[];
      };
    }>(session.shop, accessToken, ATTACH_VIDEO_MUTATION, {
      productId,
      media: [
        {
          originalSource: resourceUrl,
          mediaContentType,
          alt: safeAlt,
        },
      ],
    });

    const errs = data.productCreateMedia.mediaUserErrors;
    if (errs && errs.length > 0) {
      return jsonResponse({ error: errs[0].message }, 400);
    }

    return jsonResponse({ media: data.productCreateMedia.media[0] || null });
  } catch (err) {
    console.error('Shopify publish-media error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : '回写 Shopify 商品媒体失败。' },
      502
    );
  }
}

import {
  Env,
  PagesContext,
  SERVER_BILLING_PLANS,
  exchangeForAdminToken,
  jsonResponse,
  shopifyAdminGraphQL,
  verifyShopifySessionToken,
} from '../../../lib/shopifyEdge.ts';

const BILLING_MUTATION = `#graphql
  mutation DepthPopBilling($name: String!, $returnUrl: URL!, $trialDays: Int!, $lineItems: [AppSubscriptionLineItemInput!]!, $test: Boolean!) {
    appSubscriptionCreate(
      name: $name
      returnUrl: $returnUrl
      trialDays: $trialDays
      lineItems: $lineItems
      test: $test
    ) {
      confirmationUrl
      appSubscription {
        id
        status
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
      planId?: unknown;
    } | null;

    const planId: unknown = body?.planId;
    if (planId !== 'pro' && planId !== 'plus') {
      return jsonResponse({ error: '无效的订阅方案编号。' }, 400);
    }

    const plan = SERVER_BILLING_PLANS[planId];
    const accessToken = await exchangeForAdminToken(session.shop, session.sessionToken, env);
    const baseUrl = (env.SHOPIFY_APP_URL || new URL(request.url).origin).replace(/\/$/, '');
    const returnUrl = `${baseUrl}/?shop=${encodeURIComponent(session.shop)}&billing=confirmed`;
    const isTestCharge = env.SHOPIFY_BILLING_TEST === 'true';

    const data = await shopifyAdminGraphQL<{
      appSubscriptionCreate: {
        confirmationUrl: string | null;
        appSubscription: { id: string; status: string } | null;
        userErrors: { message: string }[];
      };
    }>(session.shop, accessToken, BILLING_MUTATION, {
      name: plan.name,
      returnUrl,
      trialDays: plan.trialDays,
      test: isTestCharge,
      lineItems: [
        {
          plan: {
            appRecurringPricingDetails: {
              price: { amount: plan.priceUsd, currencyCode: 'USD' },
              interval: 'EVERY_30_DAYS',
            },
          },
        },
      ],
    });

    const errs = data.appSubscriptionCreate.userErrors;
    if (errs && errs.length > 0) {
      return jsonResponse({ error: errs[0].message }, 400);
    }

    return jsonResponse({
      confirmationUrl: data.appSubscriptionCreate.confirmationUrl,
      subscription: data.appSubscriptionCreate.appSubscription,
    });
  } catch (err) {
    console.error('Shopify billing subscribe error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : '发起 Shopify 订阅结算失败。' },
      502
    );
  }
}

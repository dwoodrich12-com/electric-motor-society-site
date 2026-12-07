/**
 * Local webhook checks. Uses a generated test signing secret, never a live key.
 * Run: pnpm test:webhooks
 */
import express from 'express';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {
  HOLIDAY_LAUNCH_BANNER,
  HOLIDAY_LAUNCH_BLURB,
  HOLIDAY_LAUNCH_PROMO,
  HOLIDAY_LAUNCH_TRIAL_END,
  holidayLaunchActive,
} from '../shared/holidayLaunch.ts';

process.env.STRIPE_EVENT_LOG_PATH = '/tmp/ems-webhook-test-events.json';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_local_only';
delete process.env.STRIPE_SECRET_KEY;
delete process.env.MAILCHIMP_API_KEY;
delete process.env.MAILCHIMP_LIST_ID;
delete process.env.AGENTMAIL_API_KEY;
delete process.env.ADMIN_TOKEN;

const stripeModule = await import('../server/api/stripe.ts');
const formsModule = await import('../server/api/forms.ts');

const {
  default: stripeRouter,
  stripeWebhookHandler,
  setOutboundNoticeForTests,
  setStripeWriterForTests,
  resetStripeEventLogForTests,
  memberCheckoutSessionParams,
} = stripeModule;

type MailArgs = [string, string, string, string[], Record<string, string> | undefined];
type EmailArgs = [string, string];

const calls: {
  mail: MailArgs[];
  email: EmailArgs[];
  subs: { id: string; metadata: Record<string, string> }[];
  customers: { id: string; name?: string; metadata: Record<string, string> }[];
  mailShouldThrow: boolean;
} = { mail: [], email: [], subs: [], customers: [], mailShouldThrow: false };

setOutboundNoticeForTests({
  async subscribeToMailchimp(email, firstName, lastName, tags, mergeFields) {
    if (calls.mailShouldThrow) throw new Error('mailchimp down');
    calls.mail.push([email, firstName, lastName, tags, mergeFields]);
    return { success: true };
  },
  async sendNotificationEmail(subject, body) {
    if (calls.mailShouldThrow) throw new Error('mail down');
    calls.email.push([subject, body]);
    return { success: true };
  },
});

setStripeWriterForTests({
  subscriptions: {
    async update(id, params) {
      calls.subs.push({ id, metadata: (params.metadata || {}) as Record<string, string> });
      return { id };
    },
  },
  customers: {
    async update(id, params) {
      calls.customers.push({
        id,
        name: params.name,
        metadata: (params.metadata || {}) as Record<string, string>,
      });
      return { id };
    },
  },
});

resetStripeEventLogForTests();

const app = express();
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  void stripeWebhookHandler(req, res);
});
app.use(express.json());
app.use('/api/stripe', stripeRouter);
app.use('/api/forms', formsModule.default);

const server = app.listen(0);
const port = (server.address() as AddressInfo).port;
const signer = new Stripe('sk_test_local_signature_only');

function sign(payload: string, secret = process.env.STRIPE_WEBHOOK_SECRET || '') {
  return signer.webhooks.generateTestHeaderString({ payload, secret });
}

async function post(path: string, body: string, headers: Record<string, string>) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers,
    body,
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : {} };
}

async function postEvent(event: Record<string, unknown>, header?: string) {
  const payload = JSON.stringify(event);
  return post('/api/stripe/webhook', payload, {
    'Content-Type': 'application/json',
    'Stripe-Signature': header ?? sign(payload),
  });
}

function checkoutEvent(id: string, metadata: Record<string, string>, extra: Record<string, unknown> = {}) {
  return {
    id,
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: `cs_${id}`,
        object: 'checkout.session',
        mode: 'subscription',
        customer: `cus_${id}`,
        subscription: `sub_${id}`,
        customer_details: { email: 'ada@example.com', name: 'Ada Lovelace' },
        custom_fields: [
          { key: 'contact_name', text: { value: 'Ada Lovelace' } },
          { key: 'company', text: { value: 'Analytical Engines' } },
        ],
        metadata,
        ...extra,
      },
    },
  };
}

const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`ok  ${name}`);
  } else {
    failures.push(`${name}${detail ? `: ${detail}` : ''}`);
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const savedSecret = process.env.STRIPE_WEBHOOK_SECRET;
process.env.STRIPE_WEBHOOK_SECRET = '';
const missingSecret = await postEvent({ id: 'evt_no_secret', object: 'event', type: 'checkout.session.completed', data: { object: {} } });
check('unset webhook secret returns 400', missingSecret.status === 400, JSON.stringify(missingSecret.json));
process.env.STRIPE_WEBHOOK_SECRET = savedSecret;

const bad = await postEvent(checkoutEvent('evt_bad', { type: 'member', tier: 'monthly', amount: '25', interval: 'month' }), 't=1,v1=deadbeef');
check('bad signature returns 400', bad.status === 400, JSON.stringify(bad.json));

const member = await postEvent(checkoutEvent('evt_member', {
  type: 'member',
  tier: 'monthly',
  tierName: 'Monthly Member',
  amount: '25',
  interval: 'month',
}));
check('member checkout returns 200', member.status === 200 && member.json.received === true);
check('member tagged ems-member', calls.mail.some((call) => call[3].includes('ems-member') && !call[3].some((tag) => tag.startsWith('ems-sponsor-'))));
check('member email has name, email, company, tier, amount', calls.email.some(([, body]) =>
  body.includes('Ada Lovelace') && body.includes('ada@example.com') && body.includes('Analytical Engines') && body.includes('Monthly Member') && body.includes('$25') && body.includes('month')
));
check('member metadata written to subscription', calls.subs.some((item) => item.id === 'sub_evt_member' && item.metadata.company === 'Analytical Engines' && item.metadata.type === 'member'));

const mailCount = calls.mail.length;
const replay = await postEvent(checkoutEvent('evt_member', { type: 'member', tier: 'monthly', amount: '25', interval: 'month' }));
check('duplicate event is ignored', replay.status === 200 && replay.json.duplicate === true && calls.mail.length === mailCount);

const sponsor = await postEvent(checkoutEvent('evt_sponsor', {
  type: 'sponsor',
  tier: 'strategic',
  tierName: 'Strategic Sponsor',
  amount: '5000',
  interval: 'month',
  commitment_months: '12',
  commitment_start: '2026-11-19',
  commitment_end: '2027-11-19',
}));
check('sponsor checkout returns 200', sponsor.status === 200);
check('sponsor tags include ems-sponsor-strategic', calls.mail.some((call) => call[3].includes('ems-member') && call[3].includes('ems-sponsor-strategic')));
check('sponsor email records commitment end and monthly amount', calls.email.some(([, body]) =>
  body.includes('2027-11-19') && body.includes('$5,000') && body.includes('month') && body.includes('Strategic Sponsor')
));

const premier = await postEvent(checkoutEvent('evt_premier', {
  type: 'sponsor',
  tier: 'premier',
  tierName: 'Premier Sponsor',
  amount: '7500',
  interval: 'month',
  commitment_months: '12',
  commitment_start: '2026-11-25',
  commitment_end: '2027-11-25',
}));
check('premier checkout returns 200', premier.status === 200);
check('premier tags include ems-sponsor-premier', calls.mail.some((call) => call[3].includes('ems-member') && call[3].includes('ems-sponsor-premier')));
check('premier email records commitment end and monthly amount', calls.email.some(([, body]) =>
  body.includes('2027-11-25') && body.includes('$7,500') && body.includes('month') && body.includes('Premier Sponsor')
));
check('premier metadata written to subscription', calls.subs.some((item) =>
  item.id === 'sub_evt_premier' && item.metadata.tier === 'premier' && item.metadata.commitment_months === '12' && item.metadata.amount === '7500'
));

const failed = await postEvent({
  id: 'evt_failed',
  object: 'event',
  type: 'invoice.payment_failed',
  data: {
    object: {
      id: 'in_failed',
      object: 'invoice',
      customer_email: 'pay@example.com',
      amount_due: 250000,
      currency: 'usd',
      parent: { subscription_details: { subscription: 'sub_supporting', metadata: { tier: 'supporting' } } },
    },
  },
});
check('payment_failed returns 200', failed.status === 200);
check('payment_failed email names the customer and amount', calls.email.some(([subject, body]) =>
  subject.includes('Payment failed') && body.includes('pay@example.com') && body.includes('2500.00') && body.includes('supporting')
));

const deleted = await postEvent({
  id: 'evt_deleted',
  object: 'event',
  type: 'customer.subscription.deleted',
  data: {
    object: {
      id: 'sub_deleted',
      object: 'subscription',
      status: 'canceled',
      cancel_at_period_end: false,
      customer: 'cus_deleted',
      metadata: {
        tier: 'strategic',
        tierName: 'Strategic Sponsor',
        company: 'Northwind Motors',
        contact_name: 'Jordan Lee',
        commitment_end: '2027-11-19',
      },
    },
  },
});
check('subscription.deleted returns 200', deleted.status === 200);
check('cancellation email includes company and commitment end', calls.email.some(([subject, body]) =>
  subject.includes('canceled') && body.includes('Jordan Lee') && body.includes('Northwind Motors') && body.includes('2027-11-19')
));

const emailsBeforeUpdate = calls.email.length;
const updated = await postEvent({
  id: 'evt_canceling',
  object: 'event',
  type: 'customer.subscription.updated',
  data: {
    object: {
      id: 'sub_canceling',
      object: 'subscription',
      status: 'active',
      cancel_at_period_end: true,
      customer: 'cus_canceling',
      metadata: { tier: 'supporting', tierName: 'Supporting Sponsor', commitment_end: '2027-11-19' },
    },
    previous_attributes: { cancel_at_period_end: false },
  },
});
check('subscription.updated cancellation notice returns 200', updated.status === 200 && calls.email.length === emailsBeforeUpdate + 1);

const quiet = await postEvent({
  id: 'evt_quiet',
  object: 'event',
  type: 'customer.subscription.updated',
  data: {
    object: {
      id: 'sub_quiet',
      object: 'subscription',
      status: 'active',
      cancel_at_period_end: false,
      customer: 'cus_quiet',
      metadata: { tier: 'monthly' },
    },
    previous_attributes: { metadata: { company: 'old' } },
  },
});
check('unrelated subscription.updated does not email', quiet.status === 200 && calls.email.length === emailsBeforeUpdate + 1);

calls.mailShouldThrow = true;
const thrown = await postEvent(checkoutEvent('evt_throw', {
  type: 'member',
  tier: 'yearly',
  tierName: 'Elite Member (Yearly)',
  amount: '500',
  interval: 'year',
}));
calls.mailShouldThrow = false;
check('mail failure still returns 200', thrown.status === 200 && thrown.json.received === true);

process.env.STRIPE_SECRET_KEY = 'sk_test_local_not_used';
const flagship = await post('/api/stripe/create-checkout-session', JSON.stringify({ tier: 'flagship' }), {
  'Content-Type': 'application/json',
});
check('flagship checkout is rejected', flagship.status === 400, JSON.stringify(flagship.json));
check('flagship is not a checkout tier', Array.isArray(flagship.json.validTiers) && flagship.json.validTiers.includes('premier') && !flagship.json.validTiers.includes('flagship'), JSON.stringify(flagship.json));

delete process.env.STRIPE_PRICE_PREMIER;
const premierUnpriced = await post('/api/stripe/create-checkout-session', JSON.stringify({ tier: 'premier' }), {
  'Content-Type': 'application/json',
});
check('premier checkout without a price id returns 500', premierUnpriced.status === 500 && premierUnpriced.json.tier === 'premier', JSON.stringify(premierUnpriced.json));

delete process.env.STRIPE_SECRET_KEY;
const unavailable = await post('/api/stripe/create-checkout-session', JSON.stringify({ tier: 'supporting' }), {
  'Content-Type': 'application/json',
});
check('missing Stripe key returns 503', unavailable.status === 503, JSON.stringify(unavailable.json));

async function getLogs(headers: Record<string, string> = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api/forms/logs`, { headers });
  return { status: response.status };
}

delete process.env.ADMIN_TOKEN;
check('logs without ADMIN_TOKEN return 404', (await getLogs()).status === 404);
process.env.ADMIN_TOKEN = 'local-admin-token';
check('logs with the wrong token return 401', (await getLogs({ Authorization: 'Bearer nope' })).status === 401);
check('logs with the bearer token return 200', (await getLogs({ Authorization: 'Bearer local-admin-token' })).status === 200);
check('logs with X-Admin-Token return 200', (await getLogs({ 'X-Admin-Token': 'local-admin-token' })).status === 200);

check(
  'trial end is 2027-07-01T05:00:00Z',
  new Date(HOLIDAY_LAUNCH_TRIAL_END * 1000).toISOString() === '2027-07-01T05:00:00.000Z'
);
check('offer is active one second before the deadline', holidayLaunchActive(Date.parse('2027-03-01T05:58:59.000Z')));
check('offer is off at the deadline', !holidayLaunchActive(Date.parse('2027-03-01T05:59:00.000Z')));
check('offer is still active on Jan 15, 2027', holidayLaunchActive(Date.parse('2027-01-15T18:00:00.000Z')));
check(
  'banner copy is verbatim',
  HOLIDAY_LAUNCH_BANNER === 'Join by February 28, 2027 and your membership is free through June 30, 2027. No credit card needed.'
);
check(
  'blurb copy is verbatim',
  HOLIDAY_LAUNCH_BLURB === "Join the Electric Motor Society by February 28, 2027, 11:59 PM CT and your membership is free through June 30, 2027. No card required. Before July 1 we'll email you a link to add a card and continue at your tier's regular price. If you don't, your membership simply ends and you owe nothing."
);
const membersPage = fs.readFileSync(new URL('../client/src/pages/Members.tsx', import.meta.url), 'utf8');
check('members page renders the holiday copy', membersPage.includes('HOLIDAY_LAUNCH_BANNER') && membersPage.includes('HOLIDAY_LAUNCH_BLURB') && membersPage.includes('membershipUtm'));

const during = memberCheckoutSessionParams({
  tier: 'quarterly',
  priceId: 'price_quarterly_existing',
  name: 'Silver Member (Quarterly)',
  amount: 100,
  interval: 'quarter',
  successUrl: 'https://electricmotorsociety.com/members?success=true',
  cancelUrl: 'https://electricmotorsociety.com/members?canceled=true',
  now: new Date('2026-12-02T12:00:00Z'),
  utm: {
    utm_source: 'newsletter',
    utm_campaign: ' holiday ',
    promo: 'hijack',
    not_utm: 'nope',
    utm_empty: '   ',
    utm_medium: 12,
  },
});
const duringMeta = during.metadata || {};
const duringSub = during.subscription_data;
check('holiday checkout keeps the existing price', during.line_items?.[0]?.price === 'price_quarterly_existing');
check('holiday checkout still lists card as an eligible method', JSON.stringify(during.payment_method_types) === JSON.stringify(['card']));
check('holiday checkout does not require a card when nothing is due', during.payment_method_collection === 'if_required');
check('holiday trial ends at the shared timestamp', duringSub?.trial_end === HOLIDAY_LAUNCH_TRIAL_END);
check(
  'missing card at trial end cancels',
  duringSub?.trial_settings?.end_behavior?.missing_payment_method === 'cancel'
);
check('holiday metadata includes promo and utm on the session', duringMeta.promo === HOLIDAY_LAUNCH_PROMO && duringMeta.utm_source === 'newsletter' && duringMeta.utm_campaign === 'holiday');
check('holiday metadata rejects non-utm keys', duringMeta.promo !== 'hijack' && !('not_utm' in duringMeta) && !('utm_empty' in duringMeta) && !('utm_medium' in duringMeta));
check(
  'subscription metadata matches the session',
  duringSub?.metadata?.promo === HOLIDAY_LAUNCH_PROMO && duringSub?.metadata?.utm_source === 'newsletter' && duringSub?.metadata?.tier === 'quarterly'
);

const after = memberCheckoutSessionParams({
  tier: 'yearly',
  priceId: 'price_yearly_existing',
  name: 'Elite Member (Yearly)',
  amount: 500,
  interval: 'year',
  successUrl: 'https://electricmotorsociety.com/members?success=true',
  cancelUrl: 'https://electricmotorsociety.com/members?canceled=true',
  now: new Date('2027-03-01T05:59:00.000Z'),
  utm: { utm_source: 'newsletter' },
});
check('paid flow has no trial and no promo but keeps utm', after.payment_method_collection == null && after.subscription_data?.trial_end == null && after.metadata?.promo == null && after.metadata?.utm_source === 'newsletter');
check('paid flow still lists card', JSON.stringify(after.payment_method_types) === JSON.stringify(['card']));

const mailBeforeTrial = calls.mail.length;
const trialSignup = await postEvent(checkoutEvent('evt_trial', {
  type: 'member',
  tier: 'monthly',
  tierName: 'Monthly Member',
  amount: '25',
  interval: 'month',
  promo: HOLIDAY_LAUNCH_PROMO,
  utm_source: 'newsletter',
}, { payment_status: 'no_payment_required' }));
check('card-less trial checkout returns 200', trialSignup.status === 200 && trialSignup.json.received === true);
check('card-less trial still records the member', calls.mail.length === mailBeforeTrial + 1 && calls.mail.some((call) => call[0] === 'ada@example.com' && call[3].includes('ems-member')));
check('card-less trial email records the promo and no card', calls.email.some(([subject, body]) =>
  subject.includes('Monthly Member') && body.includes(HOLIDAY_LAUNCH_PROMO) && body.includes('No card collected at signup') && body.includes('newsletter') === false
));
check('card-less trial metadata is written', calls.subs.some((item) => item.id === 'sub_evt_trial' && item.metadata.promo === HOLIDAY_LAUNCH_PROMO && item.metadata.utm_source === 'newsletter'));

const mailBeforeUnpaid = calls.mail.length;
const unpaid = await postEvent(checkoutEvent('evt_unpaid', {
  type: 'member',
  tier: 'monthly',
  tierName: 'Monthly Member',
  amount: '25',
  interval: 'month',
}, { payment_status: 'unpaid' }));
check('unpaid checkout is acknowledged and not recorded', unpaid.status === 200 && calls.mail.length === mailBeforeUnpaid);

const lapsed = await postEvent({
  id: 'evt_trial_lapsed',
  object: 'event',
  type: 'customer.subscription.deleted',
  data: {
    object: {
      id: 'sub_trial_lapsed',
      object: 'subscription',
      status: 'canceled',
      cancel_at_period_end: false,
      default_payment_method: null,
      customer: 'cus_trial_lapsed',
      metadata: {
        type: 'member',
        tier: 'monthly',
        tierName: 'Monthly Member',
        promo: HOLIDAY_LAUNCH_PROMO,
        contact_name: 'Ada Lovelace',
        company: 'Analytical Engines',
      },
    },
  },
});
check('trial lapse deletion returns 200', lapsed.status === 200);
check('trial lapse email names the member and the promo', calls.email.some(([subject, body]) =>
  subject.includes('canceled') && subject.includes('Monthly Member') && body.includes('Ada Lovelace') && body.includes(HOLIDAY_LAUNCH_PROMO) && body.includes('cancels with no charge')
));

const trialEnded = await postEvent({
  id: 'evt_trial_status',
  object: 'event',
  type: 'customer.subscription.updated',
  data: {
    object: {
      id: 'sub_trial_status',
      object: 'subscription',
      status: 'canceled',
      cancel_at_period_end: false,
      default_payment_method: null,
      customer: 'cus_trial_status',
      metadata: { tier: 'yearly', tierName: 'Elite Member (Yearly)', promo: HOLIDAY_LAUNCH_PROMO },
    },
    previous_attributes: { status: 'trialing' },
  },
});
check('trial status change to canceled returns 200', trialEnded.status === 200 && calls.email.some(([subject]) => subject.includes('canceled') && subject.includes('Elite Member')));

process.env.STRIPE_SECRET_KEY = 'sk_test_local_not_used';
const badMember = await post('/api/stripe/create-member-checkout', JSON.stringify({ tier: 'lifetime' }), {
  'Content-Type': 'application/json',
});
check('unknown member tier is rejected', badMember.status === 400, JSON.stringify(badMember.json));
const missingMemberPrice = await post('/api/stripe/create-member-checkout', JSON.stringify({ tier: 'monthly', utm: { utm_source: 'newsletter' } }), {
  'Content-Type': 'application/json',
});
check('member checkout without a price id returns 500 and does not call Stripe', missingMemberPrice.status === 500 && missingMemberPrice.json.tier === 'monthly', JSON.stringify(missingMemberPrice.json));
delete process.env.STRIPE_SECRET_KEY;

server.close();
if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall webhook checks passed');

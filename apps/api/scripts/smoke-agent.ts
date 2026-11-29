import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/express-app.js';
import { closeDb, db } from '../src/db.js';

/**
 * End-to-end check of the voice/agent path with the real provider:
 * sign up, create an item, ask the model for a price change, approve it, and
 * confirm the price moved. It talks to the same HTTP routes the app uses.
 *
 *   npm run smoke:agent -w @sauda/api
 *
 * It needs LLM_API_KEY and LLM_MODEL, and it costs a few model calls.
 */
interface Result {
  status: number;
  body: unknown;
}

async function call(
  base: string,
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<Result> {
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  let body: unknown = null;

  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  return { status: response.status, body };
}

function check(label: string, condition: boolean, detail: unknown): void {
  if (condition) {
    console.log(`ok   ${label}`);
    return;
  }

  console.error(`FAIL ${label}`);
  console.error(JSON.stringify(detail, null, 2));
  throw new Error(`Smoke check failed: ${label}`);
}

async function deleteShops(shopIds: string[]): Promise<void> {
  if (shopIds.length === 0) {
    return;
  }

  const prisma = db();
  const scope = { in: shopIds };
  const itemScope = { item: { shopId: scope } };

  await prisma.proposal.deleteMany({ where: { shopId: scope } });
  await prisma.billPayment.deleteMany({ where: { bill: { shopId: scope } } });
  await prisma.bill.deleteMany({ where: { shopId: scope } });
  await prisma.orderLine.deleteMany({ where: { order: { shopId: scope } } });
  await prisma.order.deleteMany({ where: { shopId: scope } });
  await prisma.stockMovement.deleteMany({ where: itemScope });
  await prisma.stockBatch.deleteMany({ where: itemScope });
  await prisma.item.deleteMany({ where: { shopId: scope } });
  await prisma.party.deleteMany({ where: { shopId: scope } });
  await prisma.auditEntry.deleteMany({ where: { shopId: scope } });
  await prisma.deviceToken.deleteMany({ where: { owner: { shopId: scope } } });
  await prisma.owner.deleteMany({ where: { shopId: scope } });
  await prisma.shop.deleteMany({ where: { id: scope } });
}

async function staleSmokeShops(): Promise<string[]> {
  const shops = await db().shop.findMany({
    where: { loginKey: { startsWith: 'agent smoke ' } },
    select: { id: true },
  });

  return shops.map((shop) => shop.id);
}

interface ItemBody {
  item: { id: string; name: string; sellPricePaise: number };
}

interface ProposalBody {
  proposal: {
    id: string;
    status: string;
    tool: string;
    preview: { summary: string };
    result: { summary: string } | null;
  };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run the agent smoke test against production');
  }

  const run = Date.now().toString(36);
  const created: string[] = [];

  await deleteShops(await staleSmokeShops());

  const server = createApp().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    const signUp = await call(base, '/auth/signup', {
      method: 'POST',
      body: { shopName: `Agent Smoke ${run}`, password: 'kirana2026' },
    });
    check('shop signs up', signUp.status === 201, signUp);
    const session = signUp.body as { token: string; shop: { id: string } };
    created.push(session.shop.id);
    const token = session.token;

    const createItem = await call(base, '/items', {
      method: 'POST',
      token,
      body: {
        name: 'Sona Masoori Rice',
        baseUnit: 'kg',
        sellPricePaise: 5000,
        buyPricePaise: 4200,
        reorderLevel: 5,
        gstRate: 0,
      },
    });
    check('an item is created', createItem.status === 201, createItem);
    const item = (createItem.body as ItemBody).item;

    const ask = await call(base, '/agent/propose', {
      method: 'POST',
      token,
      body: { text: `Set the selling price of ${item.name} to 60 rupees`, source: 'VOICE' },
    });
    check('the agent answers', ask.status === 200, ask);

    const reply = ask.body as
      | { type: 'message'; message: string }
      | { type: 'proposal'; proposalId: string; preview: { summary: string } };

    check('the agent proposes a change', reply.type === 'proposal', ask);
    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    const unchanged = await call(base, `/items/${item.id}`, { token });
    check(
      'the proposal did not write yet',
      (unchanged.body as ItemBody).item.sellPricePaise === 5000,
      unchanged,
    );

    const approved = await call(base, `/proposals/${reply.proposalId}/commit`, {
      method: 'POST',
      token,
    });
    check('the owner approval commits', approved.status === 200, approved);
    const committed = (approved.body as ProposalBody).proposal;
    check('the proposal is committed', committed.status === 'committed', approved);
    check('the result explains the change', committed.result !== null, approved);

    const repriced = await call(base, `/items/${item.id}`, { token });
    check(
      'the price moved to 60 rupees',
      (repriced.body as ItemBody).item.sellPricePaise === 6000,
      repriced,
    );

    const again = await call(base, `/proposals/${reply.proposalId}/commit`, {
      method: 'POST',
      token,
    });
    check('a second approval is a safe replay', again.status === 200, again);
    check(
      'the replay returns the same proposal',
      (again.body as ProposalBody).proposal.id === reply.proposalId,
      again,
    );

    const secondShop = await call(base, '/auth/signup', {
      method: 'POST',
      body: { shopName: `Agent Smoke Two ${run}`, password: 'second2026' },
    });
    created.push((secondShop.body as { shop: { id: string } }).shop.id);

    const crossShop = await call(base, `/proposals/${reply.proposalId}`, {
      token: (secondShop.body as { token: string }).token,
    });
    check('another shop cannot read the proposal', crossShop.status === 404, crossShop);

    const clarify = await call(base, '/agent/propose', {
      method: 'POST',
      token,
      body: { text: 'Change the price of the other one', source: 'TOUCH' },
    });
    check('an unclear command is answered, not guessed', clarify.status === 200, clarify);
    check(
      'the unclear command created no proposal',
      (clarify.body as { type: string }).type === 'message',
      clarify,
    );
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await deleteShops([...created, ...(await staleSmokeShops())]);
    await closeDb();
  }
}

main().catch(async (error: unknown) => {
  console.error(error);
  await closeDb();
  process.exit(1);
});

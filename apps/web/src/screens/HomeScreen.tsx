import { useState } from 'react';
import type { PartyWithBalanceDto } from '@sauda/shared';
import { useSession } from '../session/SessionProvider';
import AgentSheet from '../components/AgentSheet';
import HowItWorks from '../components/HowItWorks';
import ThemeToggle from '../components/ThemeToggle';
import DashboardScreen from './DashboardScreen';
import OrdersScreen from './OrdersScreen';
import OrderDetailScreen from './OrderDetailScreen';
import BillDetailScreen from './BillDetailScreen';
import PartiesScreen from './PartiesScreen';
import PartyDetailScreen from './PartyDetailScreen';
import ItemsScreen from './ItemsScreen';
import StockScreen from './StockScreen';
import { BackButton } from '../components/states';

type Tab = 'home' | 'orders' | 'items' | 'stock' | 'parties';

type Route =
  | { name: 'tab'; tab: Tab }
  | { name: 'order'; orderId: string }
  | { name: 'bill'; billId: string }
  | { name: 'party'; partyId: string };

const TABS: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'orders', label: 'Orders' },
  { id: 'items', label: 'Items' },
  { id: 'stock', label: 'Stock' },
  { id: 'parties', label: 'Parties' },
];

function billBackLabel(from: Route): string {
  if (from.name === 'order') {
    return 'Back to order';
  }

  if (from.name === 'party') {
    return 'Back to party';
  }

  if (from.name === 'tab' && from.tab === 'home') {
    return 'Back to home';
  }

  if (from.name === 'tab' && from.tab === 'orders') {
    return 'Back to orders';
  }

  return 'Back to bills';
}

export default function HomeScreen() {
  const { shop, logout } = useSession();
  const [route, setRoute] = useState<Route>({ name: 'tab', tab: 'home' });
  const [billBack, setBillBack] = useState<Route>({ name: 'tab', tab: 'home' });
  const [orderPrefill, setOrderPrefill] = useState<
    { type: 'customer' | 'supplier'; partyId: string; partyName: string } | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const openTab = (tab: Tab) => {
    setOrderPrefill(undefined);
    setRoute({ name: 'tab', tab });
  };

  const openBill = (billId: string) => {
    setBillBack(route);
    setRoute({ name: 'bill', billId });
  };

  const activeTab = route.name === 'tab' ? route.tab : null;

  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 pt-8 pb-32">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-accent">Sauda</p>
            <h1 className="text-2xl font-semibold tracking-tight">{shop?.name}</h1>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void logout().finally(() => {
                  setBusy(false);
                });
              }}
              className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground transition hover:border-ring hover:text-primary disabled:opacity-60"
            >
              {busy ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </header>

        {route.name !== 'tab' ? (
          <BackButton
            onClick={() => {
              if (route.name === 'bill') {
                setRoute(billBack);
                return;
              }

              openTab(route.name === 'party' ? 'parties' : 'orders');
            }}
            label={route.name === 'bill' ? billBackLabel(billBack) : route.name === 'party' ? 'Back to parties' : 'Back to orders'}
          />
        ) : (
          <nav className="flex gap-2 overflow-x-auto rounded-xl border border-border bg-card p-1">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => openTab(entry.id)}
                className={
                  activeTab === entry.id
                    ? 'flex-1 whitespace-nowrap rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground'
                    : 'flex-1 whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-medium text-muted-foreground transition hover:text-foreground'
                }
              >
                {entry.label}
              </button>
            ))}
          </nav>
        )}

        {route.name === 'tab' && route.tab === 'home' ? (
          <>
            <HowItWorks />
            <DashboardScreen
              key={`home-${refreshKey}`}
              onOpenBill={openBill}
              onGoOrders={() => openTab('orders')}
            />
          </>
        ) : null}

        {route.name === 'tab' && route.tab === 'orders' ? (
          <OrdersScreen
            key={`orders-${refreshKey}`}
            {...(orderPrefill === undefined ? {} : { prefill: orderPrefill })}
            onOpenOrder={(orderId) => setRoute({ name: 'order', orderId })}
            onOpenBill={openBill}
          />
        ) : null}

        {route.name === 'order' ? (
          <OrderDetailScreen
            key={`order-${route.orderId}-${refreshKey}`}
            orderId={route.orderId}
            onBack={() => openTab('orders')}
            onOpenBill={openBill}
          />
        ) : null}

        {route.name === 'bill' ? (
          <BillDetailScreen
            key={`bill-${route.billId}-${refreshKey}`}
            billId={route.billId}
            onBack={() => setRoute(billBack)}
            onOpenOrder={(orderId) => setRoute({ name: 'order', orderId })}
          />
        ) : null}

        {route.name === 'tab' && route.tab === 'parties' ? (
          <PartiesScreen
            key={`parties-${refreshKey}`}
            onOpenParty={(partyId) => setRoute({ name: 'party', partyId })}
          />
        ) : null}

        {route.name === 'party' ? (
          <PartyDetailScreen
            key={`party-${route.partyId}-${refreshKey}`}
            partyId={route.partyId}
            onBack={() => openTab('parties')}
            onOpenBill={openBill}
            onNewOrder={(party: PartyWithBalanceDto) => {
              setOrderPrefill({ type: party.type, partyId: party.id, partyName: party.name });
              setRoute({ name: 'tab', tab: 'orders' });
            }}
          />
        ) : null}

        {route.name === 'tab' && route.tab === 'items' ? (
          <ItemsScreen key={`items-${refreshKey}`} />
        ) : null}

        {route.name === 'tab' && route.tab === 'stock' ? (
          <StockScreen key={`stock-${refreshKey}`} onGoItems={() => openTab('items')} />
        ) : null}

        <AgentSheet onCommitted={() => setRefreshKey((key) => key + 1)} />
      </div>
    </main>
  );
}
import { partnerRate } from './partner-prices.mjs';
import { currency, maskAmounts } from './screen-money';
import { minOrderRule } from './min-order.mjs';
import { customerList, listedService } from './price-lists.mjs';
import { ListNote, PriceListPick } from './PriceListPick';
import SearchSelect from './SearchSelect';
import DefaultTermsButton from './DefaultTermsButton';
import { stockBelowZeroBlocked } from './stock-rule.mjs';
import { defaultMethod, defaultSource } from './business-options.mjs';
import { alphabetical } from './alphabetical.mjs';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from './Modal';
import Icon from './Icon';
import ItemIcon from './ItemIcon';
import HeldSales from './HeldSales';
import CustomerEditor from './CustomerEditor';
import SplitPayment, { SPLIT, splitParts, splitTotal, startSplit, type SplitRow } from './SplitPayment';
import CurrencyInput from './CurrencyInput';
import ListedCombobox from './ListedCombobox';
import { useFeedbackMessage } from './Feedback';
import { useBusinessOptions } from './BusinessOptionsContext';
import { useWords } from './Words';
import { customerBalance, money } from './domain.mjs';
import { prepareCheckout, walletBalance } from './checkout.mjs';
import { applyCustomerEvent } from './customers.mjs';
import { packList, packSummary } from './pack-prices.mjs';
import { countPrice, tierList, tierPrice } from './price-tiers.mjs';
import { defaultDueAt, fromLocalInput, toLocalInput } from './job-deadlines.mjs';
import { jobSettingsDefaults } from './business-branding.mjs';
import { tileColorPicker, tileColors, tileLook } from './item-tiles.mjs';
import {
  DiscountFields,
  discountSpec,
  noDiscount,
  type DiscountDraft,
  type HeldSale,
} from './CheckoutEditor';
import {
  WALK_IN_NAME,
  addToCart,
  collectedByDefault,
  laterWorkflow,
  pricedCart,
  productCategories,
  productTiles,
  quickSaleInput,
  setQuantity,
  shelfProducts,
  tilePrice,
  typeQuantity,
  walkInCustomer,
} from './quick-sale.mjs';
import type { CheckoutEvent, CheckoutRecord, CustomerEvent, Ledger } from './types';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const label = (c: { name: string; phone: string }) => (c.phone ? `${c.name} — ${c.phone}` : c.name);
type Cart = { serviceId: string; quantity: number }[];
type Product = ReturnType<typeof shelfProducts>[number];

/**
 * Quick sale, the selling screen: search, category chips and a grid of items; the basket beside it
 * (a bar at the bottom on phones) with Clear and Hold; Pay opens the payment pop-up.
 * A retail shop uses it as the Counter (`embedded`); elsewhere it opens full-page over the app.
 */
export default function QuickSale({
  ledger,
  actor,
  busy,
  onSave,
  onClose,
  onReceipt,
  discountPolicy = { maxPercent: 0, canFlat: false },
  held,
  onHold,
  heldList = [],
  onResumeHeld,
  onDiscardHeld,
  embedded = false,
  servicesOn = true,
  onOrders,
  jobSettings = jobSettingsDefaults(),
  canChooseWorkflow = false,
  tileSettings,
  brand = { primary: '#124b40', accent: '#d9a126' },
  defaultTerms = '',
}: {
  ledger: Ledger;
  actor: { id: string; label: string };
  busy: boolean;
  onSave: (event: CheckoutEvent) => Promise<CheckoutRecord>;
  /** Back to the app (full-page) or, embedded, after a sale is completed. */
  onClose: () => void;
  onReceipt: (record: CheckoutRecord) => void;
  /** What this user may discount: the cap per item (%) and whether whole-sale/flat is allowed. */
  discountPolicy?: { maxPercent: number; canFlat: boolean };
  /** Resume a held basket. */
  held?: HeldSale;
  /** Put this basket aside on this device to serve someone else. */
  onHold?: (sale: HeldSale) => void;
  /** Baskets held on this device (the Held (N) button). */
  heldList?: HeldSale[];
  onResumeHeld?: (sale: HeldSale) => void;
  onDiscardHeld?: (sale: HeldSale) => void;
  /** Shown as the page itself (retail shops' Point of Service), not over the app. */
  embedded?: boolean;
  /** The Services page is on: the empty message can point there (retail shops add products on Products). */
  servicesOn?: boolean;
  /** Retail Point of Service: open the orders list. */
  onOrders?: () => void;
  jobSettings?: { defaultDuration: { value: number; unit: string } };
  /** Admins and above may give a sale collected later another saved workflow. */
  canChooseWorkflow?: boolean;
  /** Item tile colours (Appearance) and the brand colours they are made from. */
  tileSettings?: unknown;
  brand?: { primary: string; accent: string };
  /** The business's terms for sales documents (More options can change them for one sale). */
  defaultTerms?: string;
}) {
  const resumed =
    held?.kind === 'quick'
      ? (held.data as {
          cart: Cart;
          customerText: string;
          discount: DiscountDraft;
          newCustomer?: CustomerEvent | null;
          priceList?: string;
        })
      : null;
  const { w, stage } = useWords();
  const options = useBusinessOptions();
  const methods = options.paymentMethods.filter((m) => m.enabled);
  const products = useMemo(() => shelfProducts(ledger), [ledger]);
  const categories = useMemo(() => productCategories(products), [products]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [cart, setCart] = useState<Cart>(() =>
    (resumed?.cart ?? []).filter((l) => products.some((p) => p.id === l.serviceId)),
  );
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [discount, setDiscount] = useState<DiscountDraft>(resumed?.discount ?? noDiscount());
  const [customerText, setCustomerText] = useState(resumed?.customerText ?? WALK_IN_NAME);
  const [newCustomer, setNewCustomer] = useState<CustomerEvent | null>(resumed?.newCustomer ?? null);
  // The price list (Wholesale…): the chosen customer's own, unless someone allowed changed it for them.
  const textCustomer = ledger.customers.find((c) => !c.archived && label(c) === customerText);
  const [listPick, setListPick] = useState<{ customer: string; list: string } | null>(() =>
    resumed?.priceList !== undefined ? { customer: resumed.customerText, list: resumed.priceList } : null,
  );
  const saleList = listPick?.customer === customerText ? listPick.list : customerList(textCustomer);
  const [paying, setPaying] = useState(false);
  const [picking, setPicking] = useState<{ name: string; variants: Product[] } | null>(null);
  const [showHeld, setShowHeld] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [basketOpen, setBasketOpen] = useState(false);
  const [error, setError] = useFeedbackMessage('error');
  const blocked = stockBelowZeroBlocked();
  const anyShort = cart.some((line) => {
    const p = products.find((x) => x.id === line.serviceId);
    return p?.stock != null && line.quantity > p.stock;
  });
  let priced: ReturnType<typeof pricedCart> | null = null,
    priceError = '';
  try {
    priced = pricedCart(ledger, cart, {
      discount: discountSpec(discount),
      policy: discountPolicy,
      source: defaultSource(options),
      priceList: saleList,
      customerId: textCustomer?.id,
    });
  } catch (cause) {
    priceError = cause instanceof Error ? cause.message : String(cause);
  }
  const total = priced?.total ?? 0;
  const pieces = cart.reduce((n, l) => n + l.quantity, 0);
  const tiles = productTiles(products, query, category);
  // Tile colours (Business Settings → Appearance → Item tiles), light and dark.
  const colors = useMemo(
    () => tileColors(tileSettings, brand.primary, brand.accent),
    [tileSettings, brand.primary, brand.accent],
  );
  const pick = useMemo(
    () => tileColorPicker(tileSettings, products, colors.length),
    [tileSettings, products, colors],
  );
  const tileStyle = (p: Product) => {
    const color = colors[pick(p)] ?? colors[0];
    const light = tileLook(color),
      dark = tileLook(color, true);
    return {
      '--tile-bg': light.background,
      '--tile-ink': light.ink,
      '--tile-bg-dark': dark.background,
      '--tile-ink-dark': dark.ink,
    } as CSSProperties;
  };
  const left = (p: Product) =>
    p.stock === null ? null : p.stock - (cart.find((l) => l.serviceId === p.id)?.quantity ?? 0);
  const add = (id: string) => {
    setTyped(({ [id]: _done, ...rest }) => rest);
    setCart((c) => addToCart(c, id, 1, products.find((x) => x.id === id)?.minOrder || 1));
  };
  // Full-page: the app behind does not scroll, and Escape goes back when nothing else is open.
  useEffect(() => {
    if (embedded) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = before;
      window.removeEventListener('keydown', onKey);
    };
  }, [embedded, onClose]);
  const reset = () => {
    setCart([]);
    setTyped({});
    setDiscount(noDiscount());
    setCustomerText(WALK_IN_NAME);
    setNewCustomer(null);
    setListPick(null);
    setBasketOpen(false);
  };
  const hold = () => {
    onHold?.({
      id: held?.id ?? String(crypto.randomUUID()),
      kind: 'quick',
      heldAt: new Date().toISOString(),
      heldBy: actor.label,
      customerName: customerText === WALK_IN_NAME ? '' : customerText.split(' — ')[0],
      items: cart.map((l) => {
        const p = products.find((x) => x.id === l.serviceId);
        return `${l.quantity} × ${p?.name ?? 'Item'}`;
      }),
      total: priced ? total : null,
      data: { cart, customerText, discount, newCustomer, ...(saleList ? { priceList: saleList } : {}) },
    });
    // Embedded (retail Point of Service) the screen stays: start a fresh basket.
    if (embedded) reset();
  };
  const quickHeld = heldList.filter((h) => h.kind === 'quick');
  const screen = (
    <div
      className={`pos-screen${embedded ? ' pos-embedded' : ' pos-overlay'}`}
      role={embedded ? undefined : 'dialog'}
      aria-modal={embedded ? undefined : true}
      aria-label="Quick sale"
    >
      <header className="pos-toolbar">
        {!embedded && (
          <button type="button" className="secondary pos-back" onClick={onClose}>
            <Icon name="back" /> Back
          </button>
        )}
        <h2>Quick sale</h2>
        <label className="pos-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search items"
            placeholder="Search items or categories"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="pos-toolbar-actions">
          {onOrders && (
            <button type="button" className="secondary" onClick={onOrders}>
              <Icon name="orders" /> {w('Orders')}
            </button>
          )}
          {onResumeHeld && (
            <button
              type="button"
              className="secondary"
              disabled={!quickHeld.length}
              aria-label={`Held carts (${quickHeld.length})`}
              onClick={() => setShowHeld(true)}
            >
              <Icon name="pause" /> Held ({quickHeld.length})
            </button>
          )}
        </div>
      </header>
      {error && !paying && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <div className="pos-body">
        <section className="pos-items" aria-label="Choose items">
          {categories.length > 0 && (
            <div className="pos-chips" role="group" aria-label="Categories">
              <button
                type="button"
                className={`chip${category === '' ? ' active' : ''}`}
                aria-pressed={category === ''}
                onClick={() => setCategory('')}
              >
                All <small>{products.length}</small>
              </button>
              {categories.map((c) => (
                <button
                  type="button"
                  key={c.name}
                  className={`chip${category === c.name ? ' active' : ''}`}
                  aria-pressed={category === c.name}
                  onClick={() => setCategory(category === c.name ? '' : c.name)}
                >
                  {c.name} <small>{c.count}</small>
                </button>
              ))}
            </div>
          )}
          {!products.length ? (
            <p className="empty">
              {servicesOn
                ? w(
                    'No shelf items yet. Tick “Sold off the shelf” on a service, or use Add product on the Services page.',
                  )
                : 'No products yet. Add your first one on the Products page.'}
            </p>
          ) : !tiles.length ? (
            <p className="empty">No items match. Try another word or category.</p>
          ) : (
            <div className="pos-grid" role="group" aria-label="Items">
              {tiles.map((tile) => {
                const variants = tile.kind === 'group' ? tile.variants : [tile.product];
                const first = variants[0];
                const name = tile.kind === 'group' ? tile.name : first.name;
                const { price, from, deal } = tilePrice(variants);
                const stocked = variants.filter((v) => v.stock !== null);
                const remaining = stocked.length ? stocked.reduce((n, v) => n + (left(v) ?? 0), 0) : null;
                const out = remaining !== null && remaining <= 0;
                const inCart = cart
                  .filter((l) => variants.some((v) => v.id === l.serviceId))
                  .reduce((n, l) => n + l.quantity, 0);
                return (
                  <button
                    type="button"
                    key={tile.kind === 'group' ? tile.id : first.id}
                    className={`pos-tile${out ? ' out' : ''}${inCart ? ' in-basket' : ''}`}
                    disabled={busy}
                    aria-label={`${name}, ${from ? 'from ' : ''}${currency(price)}${
                      remaining === null ? '' : out ? ', out of stock' : `, ${remaining} left`
                    }${tile.kind === 'group' ? `, ${variants.length} options` : ''}${
                      inCart ? `, ${inCart} in the cart` : ''
                    }`}
                    onClick={() =>
                      tile.kind === 'group' ? setPicking({ name, variants: tile.variants }) : add(first.id)
                    }
                  >
                    <span className="pos-tile-art" aria-hidden="true" style={tileStyle(first)}>
                      <ItemIcon name={first.icon} />
                      {inCart > 0 && <span className="pos-tile-count">{inCart} pcs</span>}
                    </span>
                    <span className="pos-tile-body">
                      <span className="pos-tile-top">
                        <small className="pos-tile-category">{first.category || '\u00a0'}</small>
                        <small
                          className={`pos-tile-stock${out ? ' out' : remaining !== null && remaining <= Math.max(first.minimum, 0) ? ' low' : ''}`}
                        >
                          {remaining === null
                            ? tile.kind === 'group'
                              ? `${variants.length} options`
                              : 'Not tracked'
                            : out
                              ? 'Out of stock'
                              : `${remaining} left`}
                        </small>
                      </span>
                      <strong className="pos-tile-name">{name}</strong>
                      <small className="pos-tile-code">
                        {tile.kind === 'group'
                          ? `${variants.length} options`
                          : first.code || `#${first.id.slice(0, 8).toUpperCase()}`}
                      </small>
                      <span className="pos-tile-bottom">
                        <span className="pos-tile-price">
                          {from && <small>from </small>}
                          {currency(price)}
                          {deal && (
                            <small
                              className="pos-tile-deal"
                              title={deal === 'packs' ? 'Cheaper in packs' : 'Cheaper by quantity'}
                            >
                              {deal === 'packs' ? 'Packs' : 'Bulk'}
                            </small>
                          )}
                        </span>
                        {first.tags.length > 0 && (
                          <small className="pos-tile-tags">{first.tags.join(', ')}</small>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
        <section className={`pos-basket${basketOpen ? ' open' : ''}`} aria-label="Cart">
          <div className="pos-basket-head">
            <h3>
              <Icon name="basket" /> Cart
              {cart.length > 0 && <small>{pieces === 1 ? '1 piece' : `${pieces} pieces`}</small>}
            </h3>
            <button
              type="button"
              className="secondary pos-basket-close"
              aria-label="Back to the items"
              onClick={() => setBasketOpen(false)}
            >
              <Icon name="close" />
            </button>
          </div>
          <PriceListPick
            value={saleList}
            customerList={customerList(textCustomer)}
            onChange={(list) => setListPick({ customer: customerText, list })}
          />
          {!cart.length ? (
            <p className="muted pos-basket-empty">Tap an item to add it to the cart.</p>
          ) : (
            <ul className="pos-lines">
              {cart.map((line) => {
                const retail = products.find((x) => x.id === line.serviceId);
                const svc = ledger.services.find((x) => x.id === line.serviceId);
                const rate = partnerRate(ledger, textCustomer?.id, line.serviceId);
                let p = retail;
                try {
                  const listed =
                    rate && svc
                      ? { ...svc, price: rate.price, priceTiers: [], packPrices: [] }
                      : listedService(svc, saleList, line.quantity).service;
                  if (retail && listed && listed !== svc)
                    p = {
                      ...retail,
                      price: listed.price,
                      priceTiers: listed.priceTiers ?? [],
                      packPrices: listed.packPrices ?? [],
                    };
                } catch {
                  // Refused below the list's minimum: the note under the line says so.
                }
                const short = p?.stock != null && line.quantity > p.stock;
                const pack = p ? maskAmounts(packSummary(p.price, p.packPrices, line.quantity)) : '';
                return (
                  <li key={line.serviceId}>
                    <span className="pos-line-icon" aria-hidden="true">
                      <ItemIcon name={p?.icon} />
                    </span>
                    <span className="pos-line-name">
                      <strong>{p?.name}</strong>
                      <small>
                        {currency(tierPrice(p?.price ?? 0, p?.priceTiers, line.quantity))} each
                        {pack ? ` · ${pack}` : ''}
                      </small>
                      {p && p.minOrder > 0 && line.quantity < p.minOrder && (
                        <small className={minOrderRule() === 'block' ? 'danger-text' : 'stock-near-text'}>
                          {`Minimum order is ${p.minOrder}.`}
                        </small>
                      )}
                      {rate && <small>Partner price</small>}
                      {!rate && saleList && (
                        <ListNote service={svc} list={saleList} quantity={line.quantity} />
                      )}
                      {short && (
                        <small className={blocked ? 'danger-text' : 'stock-near-text'}>
                          More than the {p!.stock} in stock
                          {blocked ? '. Ask an admin to update the stock first.' : ''}
                        </small>
                      )}
                    </span>
                    <span className="pos-line-amount">{p ? currency(countPrice(p, line.quantity)) : ''}</span>
                    <span className="quick-qty">
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`One less ${p?.name}`}
                        onClick={() => {
                          setTyped(({ [line.serviceId]: _done, ...rest }) => rest);
                          setCart((c) => setQuantity(c, line.serviceId, line.quantity - 1));
                        }}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        inputMode="decimal"
                        aria-label={`Quantity of ${p?.name}`}
                        value={typed[line.serviceId] ?? String(line.quantity)}
                        onChange={(e) => {
                          const text = e.target.value;
                          setTyped((t) => ({ ...t, [line.serviceId]: text }));
                          setCart((c) => typeQuantity(c, line.serviceId, Number(text)));
                        }}
                        onBlur={() => setTyped(({ [line.serviceId]: _done, ...rest }) => rest)}
                      />
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`One more ${p?.name}`}
                        onClick={() => add(line.serviceId)}
                      >
                        +
                      </button>
                    </span>
                    <button
                      type="button"
                      className="text-button danger-text pos-line-remove"
                      aria-label={`Remove ${p?.name}`}
                      onClick={() => setCart((c) => setQuantity(c, line.serviceId, 0))}
                    >
                      <Icon name="close" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="pos-basket-foot">
            {priceError && cart.length > 0 && (
              <small className="danger-text" role="alert">
                {cart.some((l) => !(l.quantity > 0))
                  ? 'Enter a quantity for each item, or remove it.'
                  : priceError}
              </small>
            )}
            <div className="pos-total" role="status">
              <span>Total</span>
              <strong>{currency(total)}</strong>
            </div>
            <div className="pos-basket-actions">
              <button
                type="button"
                className="secondary danger-text"
                disabled={busy || !cart.length}
                onClick={() => {
                  if (!confirmClear) return setConfirmClear(true);
                  setConfirmClear(false);
                  reset();
                }}
                onBlur={() => setConfirmClear(false)}
              >
                <Icon name="waste" /> {confirmClear ? 'Yes, clear it' : 'Clear cart'}
              </button>
              {onHold && (
                <button type="button" className="secondary" disabled={busy || !cart.length} onClick={hold}>
                  <Icon name="pause" /> Hold cart
                </button>
              )}
            </div>
            <button
              type="button"
              className="pos-pay"
              disabled={busy || !cart.length || !priced || (blocked && anyShort)}
              onClick={() => {
                setError('');
                setPaying(true);
              }}
            >
              <Icon name="payments" /> Pay {currency(total)}
            </button>
          </div>
        </section>
      </div>
      {/* Phones: the basket is a bar at the bottom that opens over the items. */}
      <div className="pos-phone-bar">
        <button type="button" className="secondary" onClick={() => setBasketOpen(true)}>
          <Icon name="basket" /> Cart ({pieces}) · {currency(total)}
        </button>
        <button
          type="button"
          aria-label={`Pay ${currency(total)}`}
          disabled={busy || !cart.length || !priced || (blocked && anyShort)}
          onClick={() => {
            setError('');
            setPaying(true);
          }}
        >
          Pay
        </button>
      </div>
      {picking && (
        <Modal
          title={picking.name}
          onClose={() => setPicking(null)}
          className="pos-variant-modal"
          footer={
            <button type="button" onClick={() => setPicking(null)}>
              Done
            </button>
          }
        >
          <p className="muted">Choose one to add it to the cart.</p>
          <div className="pos-variant-list">
            {picking.variants.map((v) => {
              const n = left(v);
              const inCart = cart.find((l) => l.serviceId === v.id)?.quantity ?? 0;
              return (
                <button
                  type="button"
                  key={v.id}
                  className={`pos-variant${n !== null && n <= 0 ? ' out' : ''}`}
                  onClick={() => add(v.id)}
                >
                  <strong>{v.variantName}</strong>
                  <span>{currency(v.price)}</span>
                  {v.packPrices.length > 0 && <small>{maskAmounts(packList(v.packPrices))}</small>}
                  {v.priceTiers.length > 0 && <small>{maskAmounts(tierList(v.price, v.priceTiers))}</small>}
                  <small>
                    {n === null ? 'Not stock-tracked' : n <= 0 ? 'Out of stock' : `${n} left`}
                    {inCart ? ` · ${inCart} in the cart` : ''}
                  </small>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
      {showHeld && onResumeHeld && onDiscardHeld && (
        <Modal title={`Held carts (${quickHeld.length})`} onClose={() => setShowHeld(false)}>
          {quickHeld.length ? (
            <HeldSales
              held={quickHeld}
              busy={busy}
              onResume={(sale) => {
                setShowHeld(false);
                onResumeHeld(sale);
              }}
              onDiscard={onDiscardHeld}
            />
          ) : (
            <p className="muted">No carts held on this device.</p>
          )}
        </Modal>
      )}
      {paying && priced && (
        <PayDialog
          ledger={ledger}
          actor={actor}
          busy={busy}
          cart={cart}
          priced={priced}
          priceList={saleList}
          discount={discount}
          onDiscount={setDiscount}
          discountPolicy={discountPolicy}
          customerText={customerText}
          onCustomerText={setCustomerText}
          newCustomer={newCustomer}
          onNewCustomer={setNewCustomer}
          methods={methods}
          jobSettings={jobSettings}
          canChooseWorkflow={canChooseWorkflow}
          stageName={stage}
          w={w}
          defaultTerms={defaultTerms}
          onClose={() => setPaying(false)}
          onComplete={async (event) => {
            const record = await onSave(event);
            setPaying(false);
            reset();
            if (!embedded || held) onClose();
            onReceipt(record);
          }}
        />
      )}
    </div>
  );
  return embedded ? screen : createPortal(screen, document.body);
}

/** The payment pop-up: who, how, collected now or later, and the money. */
function PayDialog({
  ledger,
  actor,
  busy,
  cart,
  priced,
  priceList,
  discount,
  onDiscount,
  discountPolicy,
  customerText,
  onCustomerText,
  newCustomer,
  onNewCustomer,
  methods,
  jobSettings,
  canChooseWorkflow,
  stageName,
  w,
  defaultTerms,
  onClose,
  onComplete,
}: {
  ledger: Ledger;
  actor: { id: string; label: string };
  busy: boolean;
  cart: Cart;
  priced: ReturnType<typeof pricedCart>;
  priceList: string;
  discount: DiscountDraft;
  onDiscount: (d: DiscountDraft) => void;
  discountPolicy: { maxPercent: number; canFlat: boolean };
  customerText: string;
  onCustomerText: (text: string) => void;
  newCustomer: CustomerEvent | null;
  defaultTerms: string;
  onNewCustomer: (event: CustomerEvent | null) => void;
  methods: { label: string; kind: string }[];
  jobSettings: { defaultDuration: { value: number; unit: string } };
  canChooseWorkflow: boolean;
  stageName: (s: string) => string;
  w: (s: string) => string;
  onClose: () => void;
  onComplete: (event: CheckoutEvent) => Promise<void>;
}) {
  const options = useBusinessOptions();
  const [error, setError] = useFeedbackMessage('error');
  const working: Ledger =
    newCustomer && !ledger.customers.some((c) => c.id === newCustomer.data.id)
      ? (applyCustomerEvent(ledger, newCustomer) as Ledger)
      : ledger;
  const walkInId = walkInCustomer(ledger)?.id;
  const customers = working.customers.filter((c) => !c.archived && c.id !== walkInId);
  const customer = customers.find((c) => label(c) === customerText) ?? null;
  const [adding, setAdding] = useState(false);
  const [source, setSource] = useState(defaultSource(options));
  const [methodLabel, setMethodLabel] = useState(
    defaultMethod(methods, options.defaultIncomeMethod)?.label ?? methods[0]?.label ?? 'Cash',
  );
  const [received, setReceived] = useState<string | null>(null);
  const [splitRows, setSplitRows] = useState<SplitRow[] | null>(null);
  const [collected, setCollected] = useState(() => collectedByDefault(options));
  const [workflowId, setWorkflowId] = useState('');
  const [dueAt, setDueAt] = useState(() => defaultDueAt(jobSettings.defaultDuration));
  const [useWallet, setUseWallet] = useState(true);
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState('');
  const total = priced.total;
  const wallet = customer ? walletBalance(working, customer.id) : 0;
  const owes = customer ? customerBalance(working, customer.id) : 0;
  const walletUsed = customer && useWallet ? Math.min(wallet, total) : 0;
  const due = total - walletUsed;
  const tendered = splitRows
    ? splitTotal(splitRows)
    : (() => {
        try {
          return received === null ? due : money(received || '0');
        } catch {
          return null;
        }
      })();
  const change = !customer && tendered !== null && tendered > total ? tendered - total : 0;
  const delivered = stageName('Collected');
  const [terms, setTerms] = useState(defaultTerms);
  async function complete() {
    if (busy) return;
    setError('');
    try {
      if (tendered === null) throw Error('Enter the money received.');
      const parts = splitRows ? splitParts(ledger, splitRows, methods) : null;
      const method = parts
        ? { kind: parts[0].method, label: parts[0].methodLabel }
        : methods.find((m) => m.label === methodLabel);
      if (!method) throw Error('Choose a payment method.');
      if (customerText.trim() && customerText !== WALK_IN_NAME && !customer)
        throw Error('Choose a customer from the list, add a new one, or use Walk-in customer.');
      const added = newCustomer && customer?.id === newCustomer.data.id ? newCustomer : null;
      const { input } = quickSaleInput(ledger, cart, {
        customerId: added ? null : (customer?.id ?? null),
        newCustomer: added,
        tendered,
        method: method.kind,
        methodLabel: method.label,
        paidOn: paidOn || today(),
        source,
        actor,
        now: new Date().toISOString(),
        discount: discountSpec(discount),
        policy: discountPolicy,
        collected,
        dueAt,
        workflowFor: collected ? null : (id: string) => laterWorkflow(ledger, options, id, workflowId),
        useWallet: wallet > 0 && useWallet,
        reference,
        splits: parts,
        termsAndConditions: terms === defaultTerms ? undefined : terms,
        priceList,
      });
      await onComplete(prepareCheckout(ledger, input, actor) as CheckoutEvent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  return (
    <>
      <Modal
        title="Payment"
        busy={busy}
        onClose={onClose}
        className="pos-pay-modal"
        footer={
          <>
            <button type="button" className="secondary" onClick={onClose}>
              Back to cart
            </button>
            <button type="button" disabled={busy} onClick={() => void complete()}>
              <Icon name="complete" /> {busy ? 'Saving…' : `Complete sale · ${currency(total)}`}
            </button>
          </>
        }
      >
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
        <div className="pos-pay-total" role="status">
          <span>Total to pay</span>
          <strong>{currency(total)}</strong>
          {priced.discountTotal > 0 && (
            <small>
              Before discount {currency(priced.gross)} · Discount −{currency(priced.discountTotal)}
            </small>
          )}
        </div>
        <div className="pos-pay-customer">
          <ListedCombobox
            label="Customer"
            emptyText="No matching customer. Add a new one, or use Walk-in customer."
            name="customer"
            options={[WALK_IN_NAME, ...alphabetical(customers, (c) => c.name).map(label)]}
            value={customerText}
            onChange={onCustomerText}
          />
          <button type="button" className="secondary" onClick={() => setAdding(true)}>
            <Icon name="addUser" /> Add new customer
          </button>
        </div>
        {customer && (owes > 0 || wallet > 0) && (
          <div className="pos-pay-account">
            {owes > 0 && (
              <span>
                Previous balance <strong className="danger-text">{currency(owes)}</strong>
              </span>
            )}
            {wallet > 0 && (
              <label className="check-label">
                <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
                Use wallet credit ({currency(wallet)})
              </label>
            )}
          </div>
        )}
        <div className="form-grid">
          <label>
            {w('Source')}
            <SearchSelect
              label={w('Source')}
              value={source}
              onChange={setSource}
              options={options.jobSources.map((s) => ({ value: s, label: s }))}
            />
          </label>
          <label>
            Payment method
            <SearchSelect
              label="Payment method"
              value={splitRows ? SPLIT : methodLabel}
              onChange={(next) => {
                if (next !== SPLIT) {
                  setSplitRows(null);
                  return setMethodLabel(next);
                }
                setSplitRows(startSplit(methods, methodLabel, ((tendered ?? due) / 100).toFixed(2)));
              }}
              options={methods.map((m) => ({ value: m.label, label: m.label }))}
              pinned={methods.length > 1 ? [{ value: SPLIT, label: 'Split between methods…' }] : []}
            />
          </label>
        </div>
        {splitRows && (
          <SplitPayment
            rows={splitRows}
            methods={methods}
            target={customer ? undefined : due}
            onChange={setSplitRows}
            onCancel={() => setSplitRows(null)}
          />
        )}
        {(discountPolicy.maxPercent > 0 || discountPolicy.canFlat) && (
          <DiscountFields
            label="Discount"
            value={discount}
            allowFlat={discountPolicy.canFlat}
            maxPercent={discountPolicy.canFlat ? 100 : discountPolicy.maxPercent}
            onChange={onDiscount}
          />
        )}
        <div className="pos-collected" role="group" aria-label={delivered}>
          <label className="check-label">
            <input type="checkbox" checked={collected} onChange={(e) => setCollected(e.target.checked)} />
            <span>
              <strong>{delivered} now</strong>
              <small>
                {collected
                  ? `The customer takes the items now; they are marked ${delivered}.`
                  : `The items are ready later: they follow a workflow and finish as ${delivered}. Stock is taken now.`}
              </small>
            </span>
          </label>
          {!collected && (
            <div className="form-grid">
              {canChooseWorkflow && (options.workflows ?? []).length > 0 && (
                <label>
                  {w('Workflow')}
                  <SearchSelect
                    label={w('Workflow')}
                    value={workflowId}
                    onChange={setWorkflowId}
                    pinned={[{ value: '', label: "Each item's usual steps" }]}
                    options={(options.workflows ?? []).map((wf) => ({ value: wf.id, label: wf.name }))}
                  />
                </label>
              )}
              <label>
                Due
                <input
                  type="datetime-local"
                  value={toLocalInput(dueAt)}
                  onChange={(e) => setDueAt(fromLocalInput(e.target.value))}
                />
                <small>{dueAt ? 'Clear it for no deadline.' : 'No deadline.'}</small>
              </label>
            </div>
          )}
          {!collected && !customer && (
            <small className="stock-near-text">
              Choose or add a saved customer for a sale collected later.
            </small>
          )}
        </div>
        <div className="form-grid">
          <label>
            Money received (₦)
            <CurrencyInput
              aria-label="Money received (₦)"
              disabled={!!splitRows}
              value={splitRows ? ((tendered ?? 0) / 100).toFixed(2) : (received ?? (due / 100).toFixed(2))}
              onValueChange={setReceived}
            />
            {splitRows && <small>The total of the split.</small>}
          </label>
          <div className="pos-pay-change" role="status">
            {change > 0 ? (
              <>
                <span>Change to give</span>
                <strong>{currency(change)}</strong>
              </>
            ) : customer && tendered !== null && tendered < due ? (
              <>
                <span>Owed on the account</span>
                <strong className="danger-text">{currency(due - tendered)}</strong>
              </>
            ) : customer && tendered !== null && tendered > due ? (
              <>
                <span>Extra kept as wallet credit</span>
                <strong>{currency(tendered - due)}</strong>
              </>
            ) : (
              <>
                <span>Change</span>
                <strong>{currency(0)}</strong>
              </>
            )}
          </div>
        </div>
        <details className="pos-more">
          <summary>More options</summary>
          <div className="form-grid">
            <label>
              Date
              <input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} />
            </label>
            <label>
              Reference
              <input
                value={reference}
                maxLength={120}
                placeholder="Transfer or POS reference"
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
          </div>
          <label>
            Terms for this sale
            <textarea
              maxLength={5000}
              aria-label="Terms for this sale"
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </label>
          <DefaultTermsButton
            value={terms}
            defaults={defaultTerms}
            kind="invoice / sales document"
            onUse={setTerms}
          />
        </details>
      </Modal>
      {adding && (
        <CustomerEditor
          customers={working.customers}
          actor={actor}
          busy={busy}
          onClose={() => setAdding(false)}
          onSave={async (event) => {
            if (event.kind !== 'customer.created') throw Error('Add a new customer.');
            onNewCustomer(event);
            onCustomerText(label({ name: event.data.name!, phone: event.data.phone ?? '' }));
          }}
        />
      )}
    </>
  );
}

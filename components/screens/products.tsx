'use client';

/**
 * Produk & Stok: the one place for the catalog AND its stock.
 * Counters, filters, per-product stock level against its own minimum, and the stock tools (add / reduce / correct / history).
 * The Inventory page no longer exists; its database tables and history are untouched and feed the history shown here.
 */
import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Boxes, Edit3, PackageOpen, Search, Trash2 } from 'lucide-react';
import { StockDialog } from '@/components/products/stock-dialog';
import { CategoryIcon } from '@/components/shared/category-icon';
import { FadeImage } from '@/components/shared/fade-image';
import { AnimatePresence } from 'framer-motion';
import { money } from '@/lib/format';
import { minStockOf, productStats } from '@/lib/inventory';
import { listItemVariants } from '@/lib/motion';
import { stockLevel } from '@/lib/pos';
import type { AdjustMode } from '@/lib/stock';
import type { Category, Product, StockMovement } from '@/lib/types';

type View = 'all' | 'active' | 'out' | 'low';
type Order = 'name' | 'stock-low' | 'stock-high' | 'price';

const LEVEL_LABEL = { good: 'Aman', low: 'Menipis', out: 'Habis' } as const;
const SORTS: { key: Order; label: string }[] = [
  { key: 'name', label: 'Nama A–Z' },
  { key: 'stock-low', label: 'Stok terendah' },
  { key: 'stock-high', label: 'Stok tertinggi' },
  { key: 'price', label: 'Harga tertinggi' },
];

function Thumb({ product }: { product: Product }) {
  return product.image_url
    ? <span className="pk-thumb"><FadeImage src={product.image_url} alt={product.name} loading="lazy" decoding="async" /></span>
    : <span className="pk-thumb pk-thumb--empty" aria-hidden="true"><CategoryIcon name={product.categories?.name ?? product.name} size={20} strokeWidth={1.6} /></span>;
}

export function Products({ products, allProducts, categories, onEdit, onDelete, onAdjust, onLoadMovements }: {
  /** Products after the global search box. */
  products: Product[];
  /** Every product: the counters always describe the whole catalog. */
  allProducts: Product[];
  categories: Category[];
  onEdit: (product: Product) => void;
  onDelete: (id: string) => void;
  onAdjust: (product: Product, mode: AdjustMode, quantity: number, reason: string) => Promise<string | null>;
  onLoadMovements: (productId: string) => Promise<StockMovement[]>;
}) {
  const [view, setView] = useState<View>('all');
  const [category, setCategory] = useState('all');
  const [order, setOrder] = useState<Order>('name');
  const [stockFor, setStockFor] = useState<string | null>(null);
  const [localQuery, setLocalQuery] = useState('');

  const stats = useMemo(() => productStats(allProducts), [allProducts]);
  const q = localQuery.trim().toLowerCase();

  const rows = useMemo(() => {
    const list = products.filter((p) => {
      if (category !== 'all' && p.category_id !== category) return false;
      const level = stockLevel(p.stock, minStockOf(p));
      if (view === 'active' && !p.is_active) return false;
      if (view === 'out' && !(p.is_active && level === 'out')) return false;
      if (view === 'low' && !(p.is_active && level === 'low')) return false;
      if (q && !`${p.name} ${p.sku ?? ''} ${p.categories?.name ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const by: Record<Order, (a: Product, b: Product) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'id'),
      'stock-low': (a, b) => a.stock - b.stock || a.name.localeCompare(b.name, 'id'),
      'stock-high': (a, b) => b.stock - a.stock || a.name.localeCompare(b.name, 'id'),
      price: (a, b) => Number(b.price) - Number(a.price) || a.name.localeCompare(b.name, 'id'),
    };
    return [...list].sort(by[order]);
  }, [products, category, view, q, order]);

  const stockProduct = stockFor ? allProducts.find((p) => p.id === stockFor) ?? null : null;
  const tiles: { key: View; label: string; value: number; tone?: 'warn' | 'bad' }[] = [
    { key: 'all', label: 'Total produk', value: stats.total },
    { key: 'active', label: 'Produk aktif', value: stats.active },
    { key: 'out', label: 'Stok habis', value: stats.out, tone: stats.out ? 'bad' : undefined },
    { key: 'low', label: 'Stok menipis', value: stats.low, tone: stats.low ? 'warn' : undefined },
  ];

  return (
    <div className="pk-page">
      <section className="pk-stats" aria-label="Ringkasan stok">
        {tiles.map((t) => (
          <button key={t.key} type="button" className={`pk-stat ${t.tone ? `pk-stat--${t.tone}` : ''} ${view === t.key ? 'on' : ''}`} aria-pressed={view === t.key} onClick={() => setView(view === t.key ? 'all' : t.key)}>
            <span>{t.label}</span><b>{t.value}</b>
          </button>
        ))}
      </section>

      {(stats.out > 0 || stats.low > 0) && (
        <p className="pk-alert" role="status">
          <AlertTriangle size={15} />
          {stats.out > 0 && <><b>{stats.out}</b> produk habis</>}
          {stats.out > 0 && stats.low > 0 && ' dan '}
          {stats.low > 0 && <><b>{stats.low}</b> produk stoknya menipis</>}
          . Tambahkan stok agar tidak terlewat saat transaksi.
        </p>
      )}

      <section className="pk-toolbar">
        <label className="kh-search"><Search size={16} /><input type="search" value={localQuery} onChange={(e) => setLocalQuery(e.target.value)} placeholder="Cari nama, SKU, atau kategori" aria-label="Cari produk" /></label>
        <select className="kh-select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter kategori">
          <option value="all">Semua kategori</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="kh-select" value={order} onChange={(e) => setOrder(e.target.value as Order)} aria-label="Urutkan">
          {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </section>

      {rows.length === 0 ? (
        <div className="kh-empty">
          <PackageOpen size={28} strokeWidth={1.6} />
          <b>Produk tidak ditemukan</b>
          <p>Tidak ada produk yang cocok dengan pencarian atau filter ini.</p>
          {(view !== 'all' || category !== 'all' || q) && <button type="button" className="kh-btn" onClick={() => { setView('all'); setCategory('all'); setLocalQuery(''); }}>Hapus filter</button>}
        </div>
      ) : (
        <div className="pk-list">
          <div className="pk-row pk-head" aria-hidden="true"><span>Produk</span><span>Harga</span><span>Stok</span><span>Status</span><span /></div>
          {rows.map((p, i) => {
            const min = minStockOf(p);
            const level = stockLevel(p.stock, min);
            const cost = Number(p.cost);
            return (
              <motion.article key={p.id} className={`pk-row ${!p.is_active ? 'is-off' : ''} pk-row--${level}`} variants={listItemVariants} custom={i} initial="hidden" animate="visible">
                <div className="pk-product">
                  <Thumb product={p} />
                  <span className="pk-name">
                    <b>{p.name}</b>
                    <small>{[p.sku ? `SKU ${p.sku}` : null, p.categories?.name].filter(Boolean).join(' · ') || 'Tanpa kategori'}</small>
                  </span>
                </div>
                <div className="pk-price" data-label="Harga jual">
                  <b>{money(Number(p.price))}</b>
                  {Number.isFinite(cost) && cost > 0 && <small>Modal {money(cost)}</small>}
                </div>
                <div className="pk-stock" data-label="Stok">
                  <b>{p.stock}</b>
                  <span className={`pk-level pk-level--${level}`}>{LEVEL_LABEL[level]}</span>
                  <small>min {min}</small>
                </div>
                <div className="pk-status" data-label="Status"><span className={`pk-pill ${p.is_active ? 'on' : ''}`}>{p.is_active ? 'Aktif' : 'Nonaktif'}</span></div>
                <div className="pk-actions">
                  <button type="button" className="kh-btn kh-btn--outline" onClick={() => setStockFor(p.id)}><Boxes size={15} />Stok</button>
                  <button type="button" className="kh-icon" onClick={() => onEdit(p)} aria-label={`Ubah ${p.name}`} title="Ubah"><Edit3 size={16} /></button>
                  <button type="button" className="kh-icon kh-icon--danger" onClick={() => onDelete(p.id)} aria-label={`Hapus ${p.name}`} title="Hapus"><Trash2 size={16} /></button>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      <AnimatePresence>
        {stockProduct && <StockDialog key={stockProduct.id} product={stockProduct} onAdjust={onAdjust} onLoadMovements={onLoadMovements} onClose={() => setStockFor(null)} />}
      </AnimatePresence>
    </div>
  );
}

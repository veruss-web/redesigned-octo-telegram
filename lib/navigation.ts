/** Sidebar items and page titles/descriptions. */
import { BarChart3, LayoutDashboard, Package, ShoppingBag, Tags, Users, WalletCards } from 'lucide-react';
import type { Page } from '@/lib/types';

export const nav:[string,Page,any][]= [['Overview','Overview',LayoutDashboard],['Kasir','POS',ShoppingBag],['Riwayat Transaksi','Orders',WalletCards],['Analisa','Analytics',BarChart3],['Produk','Products',Package],['Kategori','Categories',Tags],['Pelanggan','Customers',Users]];

export function pageTitle(p:Page){return ({Overview:'Dashboard',POS:'Kasir',Orders:'Riwayat Transaksi',Analytics:'Analisa',Products:'Produk & Stok',Categories:'Kategori',Customers:'Pelanggan',Settings:'Pengaturan'} as any)[p]}

export function pageDescription(p:Page){return ({Overview:'Pusat kendali penjualan, stok, pelanggan, dan performa toko.',POS:'Kasir, pesanan pelanggan, dan riwayat transaksi dalam satu layar.',Orders:'Riwayat seluruh transaksi yang tersimpan di Supabase.',Analytics:'Analisa omzet, transaksi, jam sibuk, dan performa produk.',Products:'Kelola produk, harga, dan stok di satu tempat.',Categories:'Atur kategori menu agar katalog lebih rapi.',Customers:'Database pelanggan lengkap dengan kontak dan catatan.',Settings:'Pengaturan operasional toko.'} as any)[p]}

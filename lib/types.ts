/** Shared domain types (Supabase rows as the UI consumes them). */
export type Page='Overview'|'POS'|'Orders'|'Analytics'|'Products'|'Categories'|'Customers'|'Settings';

export type Category={id:string;name:string;color:string;created_at?:string;owner_id?:string};

export type Product={id:string;name:string;description:string|null;price:number;stock:number;image_url:string|null;category_id:string|null;is_active:boolean;owner_id?:string;categories?:Category|null;
  /** Stock keeping unit, unique per shop (case-insensitive). */sku?:string|null;
  /** Purchase / production cost per unit. Read-only in the UI (the product form has no cost field): shown only when the column has a value. */cost?:number|null;
  /** The product counts as "menipis" below this many units (database default 5). */min_stock?:number};

/** Validated values of the product form (numbers already parsed); what Dashboard writes to Supabase. */
export type ProductInput={name:string;description:string;price:number;stock:number;image_url:string|null;category_id:string|null;is_active:boolean;sku:string|null;min_stock:number};

export type Customer={id:string;name:string;phone:string|null;email:string|null;notes:string|null;owner_id?:string};

/** Lifecycle of an order: pending (waiting for confirmation) -> confirmed -> preparing -> completed, or cancelled. See lib/order-status.ts. */
export type OrderStatus='pending'|'confirmed'|'preparing'|'completed'|'cancelled';
export type PaymentStatus='unpaid'|'paid';

export type Order={id:string;order_number:string;customer_id?:string|null;status:string;payment_method:string;subtotal:number;discount:number;total:number;amount_paid:number;change_due:number;notes?:string|null;created_at:string;owner_id?:string;customers?:Customer|null;
  /** Missing on rows read before migration 005; lib/order-status.ts derives it from `status` then. */payment_status?:PaymentStatus;
  tax?:number;cashier_name?:string|null;branch_name?:string|null;source?:string;stock_reserved?:boolean;
  updated_at?:string;confirmed_at?:string|null;preparing_at?:string|null;completed_at?:string|null;cancelled_at?:string|null;cancel_reason?:string|null};

export type OrderItem={id:string;order_id:string;product_id?:string|null;product_name:string;quantity:number;unit_price:number;line_total:number;owner_id?:string;variant?:string|null};

/** One row of the stock history of a product (table stock_movements). `kind` is missing on rows written before migration 005. */
export type StockMovement={id:string;product_id:string;quantity_delta:number;reason:string|null;kind?:string|null;note?:string|null;stock_after?:number|null;order_id?:string|null;created_at:string};

export type CartItem=Product&{qty:number};

/** What Kasir keeps after a successful sale: the create_sale result plus the cart that was paid. */
export type Receipt={id?:string;order_number?:string;customer_id:string|null;payment_method:string;notes:string|null;created_at:string;items:CartItem[];subtotal?:number;total?:number;amount_paid?:number;change_due?:number;cashier_name?:string|null;branch_name?:string|null;payment_status?:PaymentStatus};

export type AppNotification={id:string;type:'danger'|'warning'|'success'|'info';title:string;detail:string;time:string;page:Page;targetId?:string|null;is_read?:boolean;created_at?:string};

export type CustomerTarget={name:string;qty:number};

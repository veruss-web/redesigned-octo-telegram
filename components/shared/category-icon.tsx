import { Cookie, CupSoda, Drumstick, Egg, IceCreamCone, Package, Soup, UtensilsCrossed, Wheat } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { categoryIconKey, type CategoryIconKey } from '@/lib/category-colors';

const ICONS: Record<CategoryIconKey, LucideIcon> = {
  package: Package,
  dessert: IceCreamCone,
  topping: Egg,
  drink: CupSoda,
  noodle: Soup,
  rice: Wheat,
  chicken: Drumstick,
  snack: Cookie,
  plate: UtensilsCrossed,
};

/** Line icon for a category / dish. Replaces emoji in the UI: it inherits the text colour, so it works in light and dark. */
export function CategoryIcon({ name, size = 18, strokeWidth = 1.8, className }: { name: unknown; size?: number; strokeWidth?: number; className?: string }) {
  const Icon = ICONS[categoryIconKey(name)];
  return <Icon size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
}

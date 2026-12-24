import type { Metadata } from "next";
import { InventoryView } from "@/components/inventory/inventory-view";

export const metadata: Metadata = { title: "资源清单" };

export default function InventoryPage() {
  return <InventoryView />;
}

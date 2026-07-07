import { Download } from "lucide-react";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { UploadControl } from "./UploadControl";
import { FilterBar } from "./FilterBar";
import { Button } from "@/components/ui/button";

export function TopBar() {
  const { filter } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-2.5">
      <UploadControl />
      <FilterBar />
      <Button variant="outline" size="sm" onClick={() => window.open(api.exportUrl(filter, "csv"))}>
        <Download /> CSV
      </Button>
      <Button variant="outline" size="sm" onClick={() => window.open(api.exportUrl(filter, "pdf"))}>
        <Download /> PDF
      </Button>
    </div>
  );
}

"use client";


import { useT } from "@/lib/i18n/provider";
import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePortal } from "@/components/parent-portal/portal-context";
import { loadChildFeeSummary } from "@/lib/parent-portal/store";
import { printFeeStatement } from "@/lib/parent-portal/print";
import { money } from "@/lib/students/format";

export default function ParentInvoicesPage() {
  const t = useT();
  const { selectedChild } = usePortal();
  const [fees, setFees] = useState<Awaited<ReturnType<typeof loadChildFeeSummary>> | null>(null);
  useEffect(() => {
    let live = true;
    setFees(null);
    if (!selectedChild) return;
    void loadChildFeeSummary(selectedChild).then((f) => {
      if (live) setFees(f);
    });
    return () => {
      live = false;
    };
  }, [selectedChild]);

  if (!selectedChild) {
    return <p className="text-muted-foreground">{t("parentPortalInvoices.selectAChildToViewInvoices")}</p>;
  }

  function printStatement() {
    if (!selectedChild || !fees) return;
    printFeeStatement(selectedChild, fees.ledger);
  }

  const docs = [
    {
      title: t("parentPortalInvoices.monthlyInvoice"),
      desc: `Current month fee statement for ${selectedChild.fullName}`,
    },
    {
      title: t("parentPortalInvoices.annualFeeStatement"),
      desc: "Full academic year fee summary with paid and outstanding months",
    },
    {
      title: t("parentPortalInvoices.outstandingBalanceStatement"),
      desc: fees ? `Outstanding balance: ${money(fees.outstanding)}` : "",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("parentPortalInvoices.invoicesStatements")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{selectedChild.fullName}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {docs.map((d) => (
          <div key={d.title} className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="font-semibold">{d.title}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{d.desc}</p>
            <div className="mt-4 flex gap-2">
              <Button disabled={!fees} onClick={() => printStatement()}>
                <Printer className="me-2 h-4 w-4" />
                {t("parentPortalInvoices.print")}
              </Button>
              <Button disabled={!fees} onClick={() => printStatement()}>
                <Download className="me-2 h-4 w-4" />
                {t("parentPortalInvoices.pdf")}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

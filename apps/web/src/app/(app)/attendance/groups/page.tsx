"use client";

import { SpecialGroupsList } from "@/components/attendance/special-groups-list";

export default function Page() {
  return <SpecialGroupsList base="/attendance/groups" back="/attendance" />;
}

import { PageHeader } from "../../components/PageHeader";

import { GALLERY_SECTIONS } from "./gallerySections";
import {
  ButtonSection,
  GateChecklistSection,
  LabelBadgeSection,
  PendingValueSection,
  ScoreBarSection,
  TrustDotSection,
} from "./sections/AtomSections";
import { DataTableSection } from "./sections/DataTableSection";
import {
  AppShellSection,
  ChartPanelSection,
  FilterBarSection,
  KpiStripSection,
  ListToolbarSection,
  PaginationBarSection,
  PanelSection,
  SelectFieldSection,
  TabsSection,
} from "./sections/LayoutSections";
import { DialogSection, DrawerSection, ToastSection } from "./sections/OverlaySections";
import { StatesSection } from "./sections/StateSections";

export function ComponentGallery() {
  return (
    <>
      <PageHeader title="Components" meta={["Design system", `${String(GALLERY_SECTIONS.length)} sections`]} />
      <nav aria-label="Sections" className="flex flex-wrap gap-x-3 gap-y-1 text-label font-normal">
        {GALLERY_SECTIONS.map((section) => (
          <a key={section.id} href={`#${section.id}`} className="text-primary hover:underline">
            {section.title}
          </a>
        ))}
      </nav>
      <AppShellSection />
      <FilterBarSection />
      <ListToolbarSection />
      <KpiStripSection />
      <ChartPanelSection />
      <PanelSection />
      <TabsSection />
      <DataTableSection />
      <PaginationBarSection />
      <SelectFieldSection />
      <LabelBadgeSection />
      <GateChecklistSection />
      <ScoreBarSection />
      <TrustDotSection />
      <PendingValueSection />
      <DrawerSection />
      <DialogSection />
      <ToastSection />
      <StatesSection />
      <ButtonSection />
    </>
  );
}

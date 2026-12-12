export interface GallerySection {
  id: string;
  title: string;
  states: readonly string[];
}

export const GALLERY_SECTIONS: readonly GallerySection[] = [
  {
    id: "appshell",
    title: "AppShell",
    states: ["Expanded", "Collapsed (manual)", "Auto-collapsed 1024-1279", "Drawer below 1024"],
  },
  { id: "filterbar", title: "FilterBar", states: ["Default", "Disabled"] },
  { id: "kpistrip", title: "KpiStrip", states: ["Ready", "Pending and zero", "Loading"] },
  { id: "chartpanel", title: "ChartPanel", states: ["Ready", "Loading", "Empty", "Error"] },
  { id: "tabs", title: "Tabs", states: ["With counts and toolbar", "Disabled tab"] },
  { id: "datatable", title: "DataTable", states: ["Ready (mock API)", "Loading", "Empty", "Error"] },
  { id: "labelbadge", title: "LabelBadge", states: ["Five labels", "Platform-only"] },
  { id: "gatechecklist", title: "GateChecklist", states: ["Chips", "List"] },
  { id: "scorebar", title: "ScoreBar", states: ["Score", "Zero", "Pending"] },
  { id: "trustdot", title: "TrustDot", states: ["Good", "Warning", "Low", "With breakdown", "Pending"] },
  { id: "pendingvalue", title: "PendingValue", states: ["Pending", "Confirmed zero", "Value"] },
  { id: "drawer", title: "Drawer", states: ["Right", "Left"] },
  { id: "dialog", title: "Dialog", states: ["Form dialog", "Confirm", "Destructive confirm"] },
  { id: "toast", title: "Toast", states: ["Info", "Success", "Error"] },
  { id: "states", title: "EmptyState, ErrorState, Skeleton", states: ["Empty", "Error", "Skeleton"] },
  {
    id: "button",
    title: "Button",
    states: ["Primary", "Secondary", "Ghost", "Destructive", "Disabled", "Loading", "Icon only"],
  },
];

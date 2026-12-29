import { Download } from "lucide-react";

import { Button } from "../../../components/Button";
import { formatUsd } from "../../../components/format";
import { GateChecklist } from "../../../components/GateChecklist";
import { LabelBadge, LABELS } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";
import { TrustDot } from "../../../components/TrustDot";
import { GallerySectionFrame, Row, State } from "../gallery";

import type { GateResult } from "../../../components/GateChecklist";

const GATES: GateResult[] = [
  { key: "days", status: "pass", actual: "9", threshold: "7" },
  { key: "spend", status: "pass", actual: "$3,100", threshold: "$2,500" },
  { key: "installs", status: "fail", actual: "310", threshold: "400" },
  { key: "trust", status: "na" },
  { key: "stability", status: "pass", actual: "74%", threshold: "68%" },
];

export function ButtonSection() {
  return (
    <GallerySectionFrame id="button" title="Button">
      <Row>
        <State label="Primary">
          <Button>Lưu</Button>
        </State>
        <State label="Secondary">
          <Button variant="secondary">Hủy</Button>
        </State>
        <State label="Ghost">
          <Button variant="ghost">Tất cả</Button>
        </State>
        <State label="Destructive">
          <Button variant="destructive">Xóa</Button>
        </State>
        <State label="Disabled">
          <Button disabled>Lưu</Button>
        </State>
        <State label="Loading">
          <Button loading>Đang lưu</Button>
        </State>
        <State label="Small">
          <Button size="sm" variant="secondary">
            Sửa
          </Button>
        </State>
        <State label="Icon only">
          <Button variant="ghost" iconOnly aria-label="Export CSV">
            <Download aria-hidden="true" className="size-4" />
          </Button>
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

export function PendingValueSection() {
  return (
    <GallerySectionFrame
      id="pendingvalue"
      title="PendingValue"
      note="Pending shows a dash with a tooltip; zero stays 0."
    >
      <Row>
        <State label="Pending">
          <PendingValue value={null} reason="Adjust chưa trả số liệu" />
        </State>
        <State label="Confirmed zero">
          <PendingValue value="0" format={(v) => formatUsd(v)} />
        </State>
        <State label="Value">
          <PendingValue value="1234.5" format={(v) => formatUsd(v, 2)} />
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

export function LabelBadgeSection() {
  return (
    <GallerySectionFrame id="labelbadge" title="LabelBadge">
      <State label="Five labels">
        <Row>
          {LABELS.map((label) => (
            <LabelBadge key={label} label={label} />
          ))}
        </Row>
      </State>
      <State label="Platform-only">
        <LabelBadge label="candidate" platformOnly />
      </State>
    </GallerySectionFrame>
  );
}

export function GateChecklistSection() {
  return (
    <GallerySectionFrame id="gatechecklist" title="GateChecklist">
      <State label="Chips">
        <GateChecklist gates={GATES} />
      </State>
      <State label="List">
        <div className="max-w-sm">
          <GateChecklist gates={GATES} variant="list" />
        </div>
      </State>
    </GallerySectionFrame>
  );
}

export function ScoreBarSection() {
  return (
    <GallerySectionFrame id="scorebar" title="ScoreBar">
      <Row>
        <State label="Score">
          <ScoreBar score={84} />
        </State>
        <State label="Zero">
          <ScoreBar score={0} />
        </State>
        <State label="Pending">
          <ScoreBar score={null} />
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

export function TrustDotSection() {
  return (
    <GallerySectionFrame id="trustdot" title="TrustDot">
      <Row>
        <State label="Good">
          <TrustDot value={95} />
        </State>
        <State label="Warning">
          <TrustDot value={74} />
        </State>
        <State label="Low">
          <TrustDot value={58} />
        </State>
        <State label="With breakdown">
          <TrustDot value={88} breakdown={{ coverage: 96, freshness: 88, revisionStability: 91 }} />
        </State>
        <State label="Pending">
          <TrustDot value={null} />
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

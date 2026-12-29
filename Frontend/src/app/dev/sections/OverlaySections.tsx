import { useState } from "react";

import { Button } from "../../../components/Button";
import { ConfirmDialog, Dialog } from "../../../components/Dialog";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";
import { GallerySectionFrame, Row, State } from "../gallery";

type Open = "form" | "confirm" | "destructive" | null;

export function DialogSection() {
  const { toast } = useToast();
  const [open, setOpen] = useState<Open>(null);
  const close = (): void => {
    setOpen(null);
  };
  return (
    <GallerySectionFrame id="dialog" title="Dialog">
      <Row>
        <State label="Form dialog">
          <Button
            variant="secondary"
            onClick={() => {
              setOpen("form");
            }}
          >
            Open form dialog
          </Button>
        </State>
        <State label="Confirm">
          <Button
            variant="secondary"
            onClick={() => {
              setOpen("confirm");
            }}
          >
            Open confirm dialog
          </Button>
        </State>
        <State label="Destructive confirm">
          <Button
            variant="secondary"
            onClick={() => {
              setOpen("destructive");
            }}
          >
            Open destructive dialog
          </Button>
        </State>
      </Row>
      <Dialog
        open={open === "form"}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="Xác thực lại"
        description="Nhập mật khẩu để tiếp tục"
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Hủy
            </Button>
            <Button
              onClick={() => {
                close();
                toast({ message: "Đã xác thực", kind: "success" });
              }}
            >
              Xác nhận
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1.5 text-label text-foreground-muted">
          Mật khẩu
          <input
            type="password"
            autoComplete="current-password"
            className="h-control w-full rounded-control border border-border-strong bg-surface px-3 text-table font-normal text-foreground"
          />
        </label>
      </Dialog>
      <ConfirmDialog
        open={open === "confirm"}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="Release Anomaly Hold"
        description="Dữ liệu giữ lại sẽ được ghi vào fact."
        confirmLabel="Release"
        onConfirm={() => {
          close();
          toast({ message: "Đã release · đã ghi audit", kind: "success" });
        }}
      />
      <ConfirmDialog
        open={open === "destructive"}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="Xóa credential"
        description="Thao tác này dừng mọi job của Ad Account liên quan."
        confirmLabel="Xóa"
        destructive
        onConfirm={() => {
          close();
          toast({ message: "Đã xóa credential", kind: "error" });
        }}
      />
    </GallerySectionFrame>
  );
}

export function DrawerSection() {
  const [side, setSide] = useState<"left" | "right" | null>(null);
  return (
    <GallerySectionFrame id="drawer" title="Drawer">
      <Row>
        <State label="Right">
          <Button
            variant="secondary"
            onClick={() => {
              setSide("right");
            }}
          >
            Open right drawer
          </Button>
        </State>
        <State label="Left">
          <Button
            variant="secondary"
            onClick={() => {
              setSide("left");
            }}
          >
            Open left drawer
          </Button>
        </State>
      </Row>
      <Drawer
        open={side === "right"}
        onOpenChange={(next) => {
          if (!next) setSide(null);
        }}
        title="Chi tiết nhanh"
        side="right"
        footer={
          <Button
            variant="secondary"
            onClick={() => {
              setSide(null);
            }}
          >
            Đóng
          </Button>
        }
      >
        <p className="text-table text-foreground-muted">Xem nhanh một dòng mà không rời bảng.</p>
      </Drawer>
      <Drawer
        open={side === "left"}
        onOpenChange={(next) => {
          if (!next) setSide(null);
        }}
        title="Menu"
        side="left"
      >
        <p className="text-table text-foreground-muted">Điều hướng dạng ngăn kéo cho màn hình hẹp.</p>
      </Drawer>
    </GallerySectionFrame>
  );
}

export function ToastSection() {
  const { toast } = useToast();
  return (
    <GallerySectionFrame
      id="toast"
      title="Toast"
      note="Toasts stack bottom-right, pause on hover and focus, errors stay longer."
    >
      <Row>
        <State label="Info">
          <Button
            variant="secondary"
            onClick={() => {
              toast({ message: "Đã tạo gợi ý mới · verifier: pass", kind: "info" });
            }}
          >
            Show info toast
          </Button>
        </State>
        <State label="Success">
          <Button
            variant="secondary"
            onClick={() => {
              toast({ message: "Đã lưu quyền · đã ghi audit", kind: "success" });
            }}
          >
            Show success toast
          </Button>
        </State>
        <State label="Error">
          <Button
            variant="secondary"
            onClick={() => {
              toast({ message: "Không lưu được", kind: "error" });
            }}
          >
            Show error toast
          </Button>
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

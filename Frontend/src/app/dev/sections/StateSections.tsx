import { Button } from "../../../components/Button";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { Skeleton } from "../../../components/Skeleton";
import { useToast } from "../../../components/Toast";
import { GallerySectionFrame, State } from "../gallery";

export function StatesSection() {
  const { toast } = useToast();
  return (
    <GallerySectionFrame id="states" title="EmptyState, ErrorState, Skeleton">
      <State label="Empty">
        <div className="rounded-panel border border-border">
          <EmptyState
            title="Không có campaign"
            description="Đổi bộ lọc App / OS / nền tảng"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  toast({ message: "Đã xóa bộ lọc", kind: "info" });
                }}
              >
                Xóa lọc
              </Button>
            }
          />
        </div>
      </State>
      <State label="Error">
        <div className="rounded-panel border border-border">
          <ErrorState
            code="UPSTREAM_TIMEOUT"
            onRetry={() => {
              toast({ message: "Đang thử lại", kind: "info" });
            }}
          />
        </div>
      </State>
      <State label="Skeleton">
        <div className="flex max-w-md flex-col gap-2 rounded-panel border border-border p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
        </div>
      </State>
    </GallerySectionFrame>
  );
}

// The workspace dialog: one shadcn Dialog (content id "modal"). Each show remounts the view
// from a snapshot of the workspace taken at that moment, so a dialog changes only when an
// action shows it again. Closing (close button, Escape, outside click) goes through
// actions.closeModal, which releases the record lock and returns focus.
import { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import type { ComponentType, ReactNode } from "react";
import { toast as sonner } from "sonner";
import { DataContext, useApp, useAppState } from "../lib/store.ts";
import { OrderDetail } from "./OrderDetail.tsx";
import { RequestDetail } from "./RequestDetail.tsx";
import { DeletedDetail } from "./DeletedDetail.tsx";
import { DocumentView } from "./DocumentView.tsx";
import { OrderForm } from "./OrderForm.tsx";
import { PaymentForm } from "./PaymentForm.tsx";
import { BudgetFundsForm, MasterForm } from "./MasterForm.tsx";
import { UserForm } from "./UserForm.tsx";
import { ImportForm } from "./ImportForm.tsx";
import { PayForm, ReasonForm, RestoreForm, SupplyForm, TaskDeleteForm, TaskForm } from "./SmallForms.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Toaster } from "@/components/ui/sonner";
import type { Feedback as ModalFeedback, ModalView } from "../lib/types.ts";

// Each view takes its ModalPropsMap entry as props.
const VIEWS: Record<ModalView, ComponentType<any> & { dialogClass?: string }> = {
  orderDetail: OrderDetail, requestDetail: RequestDetail, deletedDetail: DeletedDetail, documentView: DocumentView,
  orderForm: OrderForm, paymentForm: PaymentForm, masterForm: MasterForm, budgetFunds: BudgetFundsForm, userForm: UserForm, importForm: ImportForm,
  reasonForm: ReasonForm, payForm: PayForm, supply: SupplyForm, restoreForm: RestoreForm, taskForm: TaskForm, taskDelete: TaskDeleteForm,
};

const Feedback = createContext<ModalFeedback | null>(null);

// The dialog frame every view renders: the title row, then the scrolling body. A toast shown
// while the dialog is open is repeated at the top of the body.
export function Modal({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const feedback = useContext(Feedback);
  return (
    <>
      <DialogHeader className="modal-head">
        <DialogTitle id="modalTitle">{title}</DialogTitle>
      </DialogHeader>
      <div className="modal-body flex min-h-0 flex-1 flex-col overflow-y-auto px-7 py-6 max-md:px-5">
        {feedback ? (
          <Alert id="modalFeedback" role="status" variant={feedback.kind === "error" ? "destructive" : "success"} className="modal-feedback mb-5">
            <AlertDescription>{feedback.message}</AlertDescription>
          </Alert>
        ) : null}
        {children}
      </div>
    </>
  );
}

export function ModalHost() {
  const { actions } = useApp();
  const { modal } = useAppState();
  const content = useRef<HTMLDivElement>(null);
  const seq = modal?.seq;

  // Each show starts at the top with focus on the first field (or the close button).
  useLayoutEffect(() => {
    const el = content.current;
    if (!seq || !el) return;
    el.querySelector(".modal-body")?.scrollTo?.(0, 0);
    const first = el.querySelector<HTMLElement>("input:not([readonly]):not([disabled]):not([type=hidden]):not([aria-hidden=true]),[data-slot=select-trigger]:not([disabled]),textarea")
      || el.querySelector<HTMLElement>("[data-slot=dialog-close]");
    first?.focus({ preventScroll: true });
  }, [seq]);

  // View is rendered only while a modal is open.
  const View = (modal ? VIEWS[modal.view] : null)!;
  return (
    <Dialog open={!!modal} onOpenChange={(open) => { if (!open) actions.closeModal(); }}>
      {modal ? (
        <DialogContent ref={content} id="modal" aria-labelledby="modalTitle" aria-describedby={undefined}
          className={View.dialogClass} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}>
          <DataContext.Provider value={modal.snap}>
            <Feedback.Provider value={modal.feedback}>
              <View key={modal.seq} {...modal.props} />
            </Feedback.Provider>
          </DataContext.Provider>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

// Results are announced with Sonner toasts (one at a time; a new message replaces the last).
export function ToastHost() {
  const { toast } = useAppState();
  useEffect(() => {
    if (!toast?.visible) return;
    const show = toast.kind === "error" ? sonner.error : sonner.success;
    show(toast.message, { id: "portal-toast", duration: 5000 });
  }, [toast?.seq, toast?.visible]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Toaster position="bottom-right" closeButton={false} />;
}

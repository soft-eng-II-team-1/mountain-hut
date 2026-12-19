import {useToastStore, type ToastType} from "../../store";

type ToastOptions = {
  title?: string;
  // null: stays open until the user closes it
  duration?: number | null;
  action?: {label: string; onClick: () => void};
  onClose?: () => void;
};

const DEFAULT_DURATION = 4000;

const show = (type: ToastType) => (message: string, options: ToastOptions = {}) =>
  useToastStore.getState().add({
    type,
    message,
    title: options.title,
    duration:
      options.duration === undefined ? DEFAULT_DURATION : options.duration,
    action: options.action,
    onClose: options.onClose,
  });

// Call from anywhere, e.g. toast.success("Logged in")
export const toast = {
  success: show("success"),
  error: show("error"),
  info: show("info"),
  warning: show("warning"),
  dismiss: (id: number) => useToastStore.getState().remove(id),
};

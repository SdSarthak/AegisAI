import toast from 'react-hot-toast'

export const notify = {
  success: (msg: string) => toast.success(msg),
  error: (msg: string) => toast.error(msg),
  /** Something to know that isn't a failure; stays up longer, as it is usually a sentence or two */
  info: (msg: string) => toast(msg, { duration: 10000 }),
  loading: (msg: string) => toast.loading(msg),
  dismiss: (id?: string) => toast.dismiss(id),
  promise: <T,>(
    promise: Promise<T>,
    msgs: { loading: string; success: string; error: string }
  ) =>
    toast.promise(promise, {
      loading: msgs.loading,
      success: msgs.success,
      error: msgs.error,
    }),
}

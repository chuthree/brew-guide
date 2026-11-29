import { create } from 'zustand';
interface Confirmation {
  confirm(): void;
  cancel(): void;
}
export const useOverwriteConfirmation = create<{
  pending: Confirmation | null;
}>(() => ({ pending: null }));

export function confirmOverwrite(): Promise<boolean> {
  if (useOverwriteConfirmation.getState().pending)
    throw new Error('已有覆盖操作等待确认');
  return new Promise(resolve => {
    let answered = false;
    const answer = (confirmed: boolean) => {
      if (answered) return;
      answered = true;
      useOverwriteConfirmation.setState({ pending: null });
      resolve(confirmed);
    };
    useOverwriteConfirmation.setState({
      pending: {
        cancel: () => answer(false),
        confirm: () => answer(true),
      },
    });
  });
}

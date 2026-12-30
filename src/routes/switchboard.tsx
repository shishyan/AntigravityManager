import { createFileRoute } from '@tanstack/react-router';
import { SwitchboardPage } from '@/modules/switchboard/ui/SwitchboardPage';

export const Route = createFileRoute('/switchboard')({
  component: SwitchboardPage,
});

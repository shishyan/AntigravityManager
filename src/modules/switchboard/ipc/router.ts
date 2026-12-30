import { os } from '@orpc/server';
import { z } from 'zod';
import { switchboardService } from '../services/switchboard.service';

export const switchboardRouter = os.router({
  getOverview: os
    .input(
      z
        .object({
          conversationId: z.string().min(1).optional(),
        })
        .optional(),
    )
    .handler(async ({ input }) => {
      return switchboardService.getOverview(input?.conversationId);
    }),

  getContextForConversation: os
    .input(z.object({ conversationId: z.string().min(1) }))
    .handler(async ({ input }) => {
      return switchboardService.getContextForConversation(input.conversationId);
    }),

  exportConversationMarkdown: os
    .input(z.object({ conversationId: z.string().min(1) }))
    .handler(async ({ input }) => {
      const markdown = await switchboardService.exportConversationMarkdown(input.conversationId);
      return { markdown };
    }),

  getUsageStats: os
    .input(
      z
        .object({
          forceRefresh: z.boolean().optional(),
        })
        .optional(),
    )
    .handler(async ({ input }) => {
      return switchboardService.getUsageStats(input?.forceRefresh ?? false);
    }),

  getConversationHealth: os.handler(async () => {
    return switchboardService.getConversationHealth();
  }),
});

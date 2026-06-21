import { reddit } from '@devvit/web/server';

export const createPost = async () => {
  return await reddit.submitCustomPost({
    title: '⚔️ Subreddit Conquest — Claim your territory!',
  });
};

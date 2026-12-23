// Claims the channel points bonus of the channel being watched, every minute.

import {
  apiConsumerType,
  contentTypeJson,
  tvClientId,
  twitchGraphQLEndpoint,
  xDeviceId
} from '../constants/requests.constants.js';
import { currentChannel, getAuthToken } from '../utils/utils.js';

const CLAIM_INTERVAL_MS = 60000;
const URL_CHECK_MS = 1000;
const CHANNEL_POINTS_CONTEXT_HASH =
  '374314de591e69925fce3ddc2bcf085796f56ebb8cad67a0daa3165c03adc345';
const CLAIM_COMMUNITY_POINTS_HASH =
  '46aaeebe02c99afdf4fc97c7c0cba964124bf6b0af229395f1f6d1feed05b3d0';

let currentName = null;
let claimTimer = null;

// Goes through window.fetch on purpose: the network hooks pick up these
// Twitch headers (Authorization...) for the ad-free backup streams.
async function postGql(authToken, body, extraHeaders) {
  const response = await fetch(twitchGraphQLEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': contentTypeJson,
      'Client-Id': tvClientId,
      ...extraHeaders,
      'X-Device-Id': xDeviceId,
      Authorization: authToken
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

async function claimPoints(channelLogin) {
  const authToken = getAuthToken();
  if (!authToken) return;

  try {
    const context = await postGql(authToken, {
      operationName: 'ChannelPointsContext',
      variables: { channelLogin },
      extensions: {
        persistedQuery: { version: 1, sha256Hash: CHANNEL_POINTS_CONTEXT_HASH }
      }
    });
    const community = context && context.data && context.data.community;
    const claim =
      community &&
      community.channel &&
      community.channel.self &&
      community.channel.self.communityPoints &&
      community.channel.self.communityPoints.availableClaim;
    if (!claim || !claim.id) return;

    await postGql(
      authToken,
      [
        {
          operationName: 'ClaimCommunityPoints',
          variables: { input: { channelID: community.id, claimID: claim.id } },
          extensions: {
            persistedQuery: {
              version: 1,
              sha256Hash: CLAIM_COMMUNITY_POINTS_HASH
            }
          }
        }
      ],
      { 'api-consumer-type': apiConsumerType }
    );
  } catch (error) {
    console.error('Error during claim routine:', error);
  }
}

function watchChannel(channelLogin) {
  clearInterval(claimTimer);
  claimTimer = null;
  if (!channelLogin) return;
  claimPoints(channelLogin);
  claimTimer = setInterval(() => claimPoints(channelLogin), CLAIM_INTERVAL_MS);
}

setInterval(() => {
  const name = currentChannel();
  if (name === currentName) return;
  currentName = name;
  watchChannel(name);
}, URL_CHECK_MS);

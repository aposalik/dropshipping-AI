const BUFFER_API = 'https://api.buffer.com/graphql';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function bufferQuery<T = unknown>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>,
  _retry = 0,
): Promise<{ data?: T; errors?: { message: string }[] }> {
  const res = await fetch(BUFFER_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  });

  // Only retry once — retrying a daily cap burns quota for nothing
  if (res.status === 429 && _retry < 1) {
    const retryAfter = Number(res.headers.get('Retry-After') ?? 0);
    const wait = retryAfter > 0 ? retryAfter * 1000 : 2000;
    await sleep(wait);
    return bufferQuery<T>(apiKey, query, variables, _retry + 1);
  }

  if (!res.ok) throw new Error(`Buffer API ${res.status}`);
  return res.json();
}

export const Q_ACCOUNT = `
  query {
    account {
      id
      email
      name
      avatar
      organizations {
        id
        name
      }
    }
  }
`;

export const Q_CHANNELS = `
  query GetChannels($input: ChannelsInput!) {
    channels(input: $input) {
      id
      name
      service
      type
      descriptor
      avatar
      externalLink
      isDisconnected
      isLocked
      timezone
    }
  }
`;

// Correct Buffer schema: metrics is [{type, value}], first is top-level, organizationId required
export const Q_POSTS = `
  query GetPosts($input: PostsInput!, $first: Int) {
    posts(input: $input, first: $first) {
      edges {
        node {
          id
          text
          status
          scheduledAt
          sentAt
          metrics {
            type
            value
          }
        }
      }
    }
  }
`;

export const M_CREATE_POST = `
  mutation CreatePost($input: PostCreateInput!) {
    postCreate(input: $input) {
      post {
        id
        status
        scheduledAt
        text
      }
      errors {
        message
        code
      }
    }
  }
`;

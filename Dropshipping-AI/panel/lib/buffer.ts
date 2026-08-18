const BUFFER_API = 'https://api.buffer.com/graphql';

export async function bufferQuery<T = unknown>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>,
): Promise<{ data?: T; errors?: { message: string }[] }> {
  const res = await fetch(BUFFER_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  });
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

export const Q_POSTS = `
  query GetPosts($input: PostsInput!) {
    posts(input: $input) {
      edges {
        node {
          id
          text
          status
          scheduledAt
          sentAt
          statistics {
            impressions
            engagements
            clicks
            reach
            likes
            comments
            shares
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

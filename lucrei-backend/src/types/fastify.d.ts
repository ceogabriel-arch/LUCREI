import 'fastify';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    // kind/verifier: só no linkToken do vínculo iFood (modules/ifood/routes.ts).
    // kind 'oauth_state' + mp/flow/jti: só no state OAuth de conexão de loja
    // (lib/marketplace-connection.ts).
    payload: {
      sub: string;
      returnUrl?: string;
      tv?: number;
      kind?: 'ifood_link' | 'oauth_state';
      verifier?: string;
      mp?: string;
      flow?: 'finalize';
      jti?: string;
    };
    // iat/exp: postos pelo próprio @fastify/jwt ao assinar - token de sessão
    // antigo não tem exp (ver lib/session-token.ts).
    user: { sub: string; returnUrl?: string; tv?: number; iat?: number; exp?: number };
  }
}

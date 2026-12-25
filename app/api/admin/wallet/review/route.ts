import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireAdmin } from '@/app/lib/wallet-auth';
import { notifyUser, formatMicroFr } from '@/app/lib/notifications';

type Action = 'approve_deposit' | 'reject_deposit' | 'approve_withdrawal' | 'reject_withdrawal' | 'mark_paid';
type RequestState = {
  id: string;
  user_id: string;
  kind: 'deposit' | 'withdrawal';
  status: string;
  amount: number;
  amount_micro: number | null;
  currency: string;
  net_amount: number;
};

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: { id?: unknown; action?: unknown; reason?: unknown; txHash?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const id = typeof body.id === 'string' ? body.id : '';
  const action = body.action as Action;
  const validActions: Action[] = [
    'approve_deposit', 'reject_deposit', 'approve_withdrawal', 'reject_withdrawal', 'mark_paid',
  ];
  if (!id || id.length > 64 || !validActions.includes(action)) {
    return Response.json({ error: 'Demande ou action invalide.' }, { status: 400 });
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const txHash = typeof body.txHash === 'string' ? body.txHash.trim() : '';
  if ((action === 'reject_deposit' || action === 'reject_withdrawal') &&
      (reason.length < 2 || reason.length > 500)) {
    return Response.json({ error: 'Un motif de refus de 2 à 500 caractères est requis.' }, { status: 400 });
  }

  const current = await env.DB.prepare(
    'SELECT id, user_id, kind, status, amount, amount_micro, currency, net_amount FROM wallet_requests WHERE id = ? LIMIT 1',
  ).bind(id).first<RequestState>();

  const now = Math.floor(Date.now() / 1000);

  // Crypto deposits live in their own table: approve credits the deposited
  // asset holding (USD, BTC...), reject only updates the request status.
  if (!current) {
    const crypto = await env.DB.prepare(
      "SELECT id, user_id, currency, amount_micro, status FROM wallet_crypto_deposits WHERE id = ? LIMIT 1",
    ).bind(id).first<{
      id: string;
      user_id: string;
      currency: string;
      amount_micro: number;
      status: string;
    }>();
    if (crypto) {
      if (action !== 'approve_deposit' && action !== 'reject_deposit') {
        return Response.json({ error: 'Cette transition n’est pas autorisée pour un dépôt crypto.' }, { status: 400 });
      }
      if (crypto.status !== 'pending') {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      if (action === 'reject_deposit' && (reason.length < 2 || reason.length > 500)) {
        return Response.json({ error: 'Un motif de refus de 2 à 500 caractères est requis.' }, { status: 400 });
      }
      const targetStatus = action === 'approve_deposit' ? 'approved' : 'rejected';
      const cryptoUpdate = env.DB.prepare(
        `UPDATE wallet_crypto_deposits
         SET status = ?, rejection_reason = ?, reviewed_at = ?, reviewed_by = 'admin'
         WHERE id = ? AND status = 'pending'`,
      ).bind(
        targetStatus,
        action === 'reject_deposit' ? reason : null,
        now,
        id,
      );
      const cryptoStatements = [cryptoUpdate];
      if (action === 'approve_deposit') {
        cryptoStatements.push(
          env.DB.prepare(
            `INSERT INTO wallet_holdings (user_id, currency, amount_micro, updated_at)
             SELECT ?, ?, ?, ? WHERE changes() = 1
             ON CONFLICT(user_id, currency) DO UPDATE SET
               amount_micro = wallet_holdings.amount_micro + excluded.amount_micro,
               updated_at = excluded.updated_at`,
          ).bind(crypto.user_id, crypto.currency, crypto.amount_micro, now),
        );
      }
      const cryptoResults = await env.DB.batch(cryptoStatements);
      if (!cryptoResults[0].meta.changes) {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      if (action === 'approve_deposit') {
        await notifyUser({
          userId: crypto.user_id,
          type: 'deposit',
          title: 'Dépôt crypto crédité',
          body: `+${formatMicroFr(crypto.amount_micro)} ${crypto.currency} ajoutés à votre portefeuille.`,
          amountMicro: crypto.amount_micro,
          currency: crypto.currency,
          link: '/wallet/history',
        });
      } else {
        await notifyUser({
          userId: crypto.user_id,
          type: 'deposit_rejected',
          title: 'Dépôt crypto refusé',
          body: `${formatMicroFr(crypto.amount_micro)} ${crypto.currency} — ${reason}`,
          amountMicro: crypto.amount_micro,
          currency: crypto.currency,
          link: '/wallet/history',
        });
      }
      return Response.json({ success: true, status: targetStatus });
    }

    // Crypto withdrawals also live in their own table. The asset was reserved
    // from wallet_holdings on creation: rejection refunds it, mark_paid stores
    // the payout transaction hash.
    const cryptoWithdrawal = await env.DB.prepare(
      `SELECT id, user_id, currency, amount_micro, net_micro, network, status
       FROM wallet_crypto_withdrawals WHERE id = ? LIMIT 1`,
    ).bind(id).first<{
      id: string;
      user_id: string;
      currency: string;
      amount_micro: number;
      net_micro: number;
      network: string;
      status: string;
    }>();
    if (!cryptoWithdrawal) return Response.json({ error: 'Demande introuvable.' }, { status: 404 });
    if (action !== 'approve_withdrawal' && action !== 'reject_withdrawal' && action !== 'mark_paid') {
      return Response.json({ error: 'Cette transition n’est pas autorisée pour un retrait crypto.' }, { status: 400 });
    }
    if (action === 'approve_withdrawal') {
      if (cryptoWithdrawal.status !== 'pending') {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      const results = await env.DB.prepare(
        `UPDATE wallet_crypto_withdrawals
         SET status = 'approved', rejection_reason = NULL, reviewed_at = ?, reviewed_by = 'admin'
         WHERE id = ? AND status = 'pending'`,
      ).bind(now, id).run();
      if (!results.meta.changes) {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      await notifyUser({
        userId: cryptoWithdrawal.user_id,
        type: 'withdrawal_approved',
        title: 'Retrait crypto validé',
        body: `${formatMicroFr(cryptoWithdrawal.net_micro)} ${cryptoWithdrawal.currency} seront envoyés sur ${cryptoWithdrawal.network}.`,
        amountMicro: cryptoWithdrawal.net_micro,
        currency: cryptoWithdrawal.currency,
        link: '/wallet/history',
      });
      return Response.json({ success: true, status: 'approved' });
    }
    if (action === 'reject_withdrawal') {
      if (reason.length < 2 || reason.length > 500) {
        return Response.json({ error: 'Un motif de refus de 2 à 500 caractères est requis.' }, { status: 400 });
      }
      if (cryptoWithdrawal.status !== 'pending') {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      const results = await env.DB.batch([
        env.DB.prepare(
          `UPDATE wallet_crypto_withdrawals
           SET status = 'rejected', rejection_reason = ?, reviewed_at = ?, reviewed_by = 'admin'
           WHERE id = ? AND status = 'pending'`,
        ).bind(reason, now, id),
        env.DB.prepare(
          `INSERT INTO wallet_holdings (user_id, currency, amount_micro, updated_at)
           SELECT ?, ?, ?, ? WHERE changes() = 1
           ON CONFLICT(user_id, currency) DO UPDATE SET
             amount_micro = wallet_holdings.amount_micro + excluded.amount_micro,
             updated_at = excluded.updated_at`,
        ).bind(cryptoWithdrawal.user_id, cryptoWithdrawal.currency, cryptoWithdrawal.amount_micro, now),
      ]);
      if (!results[0].meta.changes) {
        return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
      }
      await notifyUser({
        userId: cryptoWithdrawal.user_id,
        type: 'withdrawal_rejected',
        title: 'Retrait crypto refusé — montant remboursé',
        body: `${formatMicroFr(cryptoWithdrawal.amount_micro)} ${cryptoWithdrawal.currency} ont été recrédités. ${reason}`,
        amountMicro: cryptoWithdrawal.amount_micro,
        currency: cryptoWithdrawal.currency,
        link: '/wallet/history',
      });
      return Response.json({ success: true, status: 'rejected' });
    }
    // mark_paid
    if (cryptoWithdrawal.status !== 'approved') {
      return Response.json({ error: 'Le retrait doit d’abord être validé avant le paiement.' }, { status: 409 });
    }
    if (txHash.length < 6 || txHash.length > 200) {
      return Response.json({ error: 'Le hash de la transaction de paiement est requis.' }, { status: 400 });
    }
    const results = await env.DB.prepare(
      `UPDATE wallet_crypto_withdrawals
       SET status = 'paid', tx_hash = ?, paid_at = ?
       WHERE id = ? AND status = 'approved'`,
    ).bind(txHash, now, id).run();
    if (!results.meta.changes) {
      return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
    }
    await notifyUser({
      userId: cryptoWithdrawal.user_id,
      type: 'withdrawal_paid',
      title: 'Retrait crypto payé',
      body: `${formatMicroFr(cryptoWithdrawal.net_micro)} ${cryptoWithdrawal.currency} envoyés sur ${cryptoWithdrawal.network}. Transaction : ${txHash}`,
      amountMicro: cryptoWithdrawal.net_micro,
      currency: cryptoWithdrawal.currency,
      link: '/wallet/history',
    });
    return Response.json({ success: true, status: 'paid' });
  }

  const transitions: Record<Action, { kind: RequestState['kind']; from: string; to: string }> = {
    approve_deposit: { kind: 'deposit', from: 'pending', to: 'approved' },
    reject_deposit: { kind: 'deposit', from: 'pending', to: 'rejected' },
    approve_withdrawal: { kind: 'withdrawal', from: 'pending', to: 'approved' },
    reject_withdrawal: { kind: 'withdrawal', from: 'pending', to: 'rejected' },
    mark_paid: { kind: 'withdrawal', from: 'approved', to: 'paid' },
  };
  const transition = transitions[action];
  if (current.kind !== transition.kind || current.status !== transition.from) {
    return Response.json({ error: 'Cette transition n’est pas autorisée pour le statut actuel.' }, { status: 409 });
  }

  const update = env.DB.prepare(
    `UPDATE wallet_requests
     SET status = ?, rejection_reason = ?, reviewed_at = ?, reviewed_by = 'admin'
     WHERE id = ? AND kind = ? AND status = ?`,
  ).bind(
    transition.to,
    action === 'reject_deposit' || action === 'reject_withdrawal' ? reason : null,
    now,
    id,
    transition.kind,
    transition.from,
  );
  const statements = [update];
  if (action === 'approve_deposit') {
    statements.push(
      env.DB.prepare(
        `UPDATE wallet_accounts
         SET balance = balance + (SELECT amount FROM wallet_requests WHERE id = ?), updated_at = ?
         WHERE user_id = (SELECT user_id FROM wallet_requests WHERE id = ?) AND changes() = 1`,
      ).bind(id, now, id),
      env.DB.prepare(
        `INSERT INTO wallet_ledger
         (id, user_id, request_id, entry_type, direction, amount, created_at)
         SELECT ?, user_id, id, 'deposit_credit', 'in', amount, ?
         FROM wallet_requests WHERE id = ? AND changes() = 1`,
      ).bind(crypto.randomUUID(), now, id),
    );
  } else if (action === 'reject_withdrawal') {
    statements.push(
      env.DB.prepare(
        `UPDATE wallet_accounts
         SET balance = balance + (SELECT amount FROM wallet_requests WHERE id = ?), updated_at = ?
         WHERE user_id = (SELECT user_id FROM wallet_requests WHERE id = ?) AND changes() = 1`,
      ).bind(id, now, id),
      env.DB.prepare(
        `INSERT INTO wallet_ledger
         (id, user_id, request_id, entry_type, direction, amount, created_at)
         SELECT ?, user_id, id, 'withdrawal_refund', 'in', amount, ?
         FROM wallet_requests WHERE id = ? AND changes() = 1`,
      ).bind(crypto.randomUUID(), now, id),
    );
  }

  const results = await env.DB.batch(statements);
  if (!results[0].meta.changes) {
    return Response.json({ error: 'La demande a déjà été traitée.' }, { status: 409 });
  }
  const amountAr = current.amount.toLocaleString('fr-FR');
  const netAr = current.net_amount.toLocaleString('fr-FR');
  if (action === 'approve_deposit') {
    await notifyUser({
      userId: current.user_id,
      type: 'deposit',
      title: 'Dépôt crédité',
      body: `+${amountAr} Ar ajoutés à votre solde.`,
      amountMicro: current.amount_micro ?? current.amount * 1_000_000,
      currency: current.currency || 'MGA',
      link: '/wallet/history',
    });
  } else if (action === 'reject_deposit') {
    await notifyUser({
      userId: current.user_id,
      type: 'deposit_rejected',
      title: 'Dépôt refusé',
      body: `${amountAr} Ar — ${reason}`,
      amountMicro: current.amount_micro ?? current.amount * 1_000_000,
      currency: current.currency || 'MGA',
      link: '/wallet/history',
    });
  } else if (action === 'approve_withdrawal') {
    await notifyUser({
      userId: current.user_id,
      type: 'withdrawal_approved',
      title: 'Retrait validé',
      body: `${netAr} Ar nets seront envoyés après paiement.`,
      amountMicro: current.net_amount * 1_000_000,
      currency: 'MGA',
      link: '/wallet/history',
    });
  } else if (action === 'reject_withdrawal') {
    await notifyUser({
      userId: current.user_id,
      type: 'withdrawal_rejected',
      title: 'Retrait refusé — montant remboursé',
      body: `${amountAr} Ar ont été recrédités. ${reason}`,
      amountMicro: current.amount_micro ?? current.amount * 1_000_000,
      currency: current.currency || 'MGA',
      link: '/wallet/history',
    });
  } else if (action === 'mark_paid') {
    await notifyUser({
      userId: current.user_id,
      type: 'withdrawal_paid',
      title: 'Retrait payé',
      body: `${netAr} Ar envoyés.`,
      amountMicro: current.net_amount * 1_000_000,
      currency: 'MGA',
      link: '/wallet/history',
    });
  }
  return Response.json({ success: true, status: transition.to });
}

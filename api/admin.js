// api/admin.js
// Rotas do painel administrativo — PROTEGIDAS por token Bearer
// Operações: GET dashboard, POST estoque, POST rastreio

import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// ── Autenticação ──────────────────────────────────────────
function autenticar(req) {
  const auth  = req.headers['authorization'] || '';
  const token = auth.replace('Bearer ', '').trim();
  const adminToken = process.env.ADMIN_TOKEN || '';
  if (!adminToken || token.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(adminToken));
  } catch (_) { return false; }
}

function sanitize(val, max = 300) {
  if (typeof val !== 'string') return '';
  return val.replace(/[<>"';&`\\]/g, '').trim().slice(0, max);
}

// Escapa HTML para uso seguro dentro dos e-mails
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const remetente = () => process.env.EMAIL_FROM || 'noreply@fortsecsecurity.com';

// ── Enviar e-mail de rastreio via Resend ──────────────────
async function enviarEmailRastreio(pedido, codigoRastreio) {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return false;

  const primeiroNome = esc((pedido.nome || '').split(' ')[0]);
  const nomeCompleto = esc(pedido.nome);
  const cep          = esc(String(pedido.cep ?? '').replace(/(\d{5})(\d{3})/, '$1-$2'));
  const complemento  = pedido.complemento ? ', ' + esc(pedido.complemento) : '';
  const codigo       = esc(codigoRastreio);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${resendKey}`
    },
    body: JSON.stringify({
      from:    remetente(),
      to:      [pedido.email],
      subject: '🚚 Seu pedido foi enviado! — FORTSEC Security',
      html: `
        <div style="font-family:Arial,sans-serif;background:#0a0a0a;color:#fff;padding:40px;border-radius:12px;max-width:600px;margin:0 auto">
          <h1 style="color:#00ffff;font-size:22px;letter-spacing:2px;margin-bottom:8px">PEDIDO ENVIADO!</h1>
          <p style="color:#b0b0b0;font-size:14px;margin-bottom:32px">FORTSEC OFFENSIVE SECURITY</p>

          <p style="color:#fff;font-size:16px;margin-bottom:24px">
            Olá, <strong>${primeiroNome}</strong>! Seu Bluetooth Jammer foi despachado.
          </p>

          <div style="background:#121212;border:1px solid rgba(0,255,255,0.4);border-radius:12px;padding:28px;margin-bottom:24px;text-align:center">
            <p style="color:#00ffff;font-size:11px;letter-spacing:3px;margin-bottom:12px">CÓDIGO DE RASTREIO</p>
            <p style="color:#00ff88;font-size:28px;font-weight:bold;letter-spacing:4px;font-family:monospace">${codigo}</p>
            <p style="color:#606060;font-size:12px;margin-top:12px">
              Rastreie em <a href="https://rastreamento.correios.com.br/app/index.php" style="color:#00ffff">correios.com.br</a>
            </p>
          </div>

          <div style="background:#121212;border:1px solid rgba(0,255,136,0.2);border-radius:10px;padding:20px;margin-bottom:24px">
            <p style="color:#b0b0b0;font-size:13px;line-height:2">
              <strong style="color:#fff">Destinatário:</strong> ${nomeCompleto}<br>
              <strong style="color:#fff">Endereço:</strong> ${esc(pedido.logradouro)}, ${esc(pedido.numero)}${complemento} — ${esc(pedido.bairro)}, ${esc(pedido.cidade)}/${esc(pedido.estado)}<br>
              <strong style="color:#fff">CEP:</strong> ${cep}
            </p>
          </div>

          <p style="color:#606060;font-size:12px;text-align:center">
            Qualquer dúvida: contato@fortsecsecurity.com<br>
            FORTSEC OFFENSIVE SECURITY
          </p>
        </div>
      `
    })
  });

  if (!res.ok) console.error('Resend rastreio falhou', res.status, await res.text());
  return res.ok;
}

// ── HTML do e-mail de volta ao estoque ────────────────────
function htmlWaitlist() {
  return `
    <div style="font-family:Arial,sans-serif;background:#0a0a0a;color:#fff;padding:40px;border-radius:12px;max-width:600px;margin:0 auto">
      <h1 style="color:#00ff88;font-size:22px;letter-spacing:2px;margin-bottom:8px">VOLTOU AO ESTOQUE!</h1>
      <p style="color:#b0b0b0;font-size:14px;margin-bottom:24px">FORTSEC OFFENSIVE SECURITY</p>
      <p style="color:#fff;font-size:16px;margin-bottom:28px">
        O Bluetooth Jammer 2.4 GHz voltou ao estoque! <br>
        Corra — as unidades são limitadas.
      </p>
      <a href="${process.env.SITE_URL}/jammer-detalhes"
         style="display:inline-block;padding:16px 40px;background:linear-gradient(135deg,#00ff88,#00ffff);border-radius:30px;color:#000;font-weight:bold;font-size:15px;text-decoration:none;letter-spacing:2px">
        COMPRAR AGORA
      </a>
      <p style="color:#606060;font-size:11px;margin-top:32px;text-align:center">
        FORTSEC OFFENSIVE SECURITY · contato@fortsecsecurity.com
      </p>
    </div>
  `;
}

// ── Notificar waitlist via Resend ─────────────────────────
// Retorna apenas os e-mails que receberam a mensagem com sucesso.
async function notificarWaitlist() {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return [];

  const { data: lista, error } = await supabase
    .from('waitlist')
    .select('email')
    .order('criado_em', { ascending: true });
  if (error || !lista?.length) return [];

  const enviados = [];

  // Um e-mail por destinatário: ninguém vê os endereços dos outros.
  // O endpoint /emails/batch aceita até 100 mensagens por chamada.
  for (let i = 0; i < lista.length; i += 100) {
    const lote = lista.slice(i, i + 100);

    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${resendKey}` },
      body: JSON.stringify(
        lote.map(r => ({
          from:    remetente(),
          to:      [r.email],
          subject: '⚡ Bluetooth Jammer voltou ao estoque — FORTSEC',
          html:    htmlWaitlist()
        }))
      )
    });

    if (res.ok) {
      enviados.push(...lote.map(r => r.email));
    } else {
      console.error('Resend batch falhou', res.status, await res.text());
    }
  }

  return enviados;
}

// ─────────────────────────────────────────────────────────
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!autenticar(req)) return res.status(401).json({ erro: 'Não autorizado' });

  const { action } = req.query;

  // ── GET dashboard ─────────────────────────────────────
  if (req.method === 'GET' && action === 'dashboard') {
    const [{ data: stock }, { data: pedidos }, { data: waitlist }] = await Promise.all([
      supabase.from('estoque').select('quantidade').eq('produto', 'jammer').single(),
      supabase.from('pedidos').select('*').order('criado_em', { ascending: false }).limit(100),
      supabase.from('waitlist').select('email, criado_em').order('criado_em', { ascending: false }).limit(200),
    ]);

    return res.status(200).json({
      estoque:  stock?.quantidade ?? 0,
      pedidos:  pedidos  || [],
      waitlist: waitlist || [],
    });
  }

  // ── POST atualizar estoque ────────────────────────────
  if (req.method === 'POST' && action === 'estoque') {
    const qtd = parseInt(req.body?.quantidade ?? -1, 10);
    if (isNaN(qtd) || qtd < 0 || qtd > 9999)
      return res.status(422).json({ erro: 'Quantidade inválida (0–9999)' });

    const eraZero = await (async () => {
      const { data } = await supabase.from('estoque').select('quantidade').eq('produto', 'jammer').single();
      return (data?.quantidade ?? 0) === 0;
    })();

    const { error } = await supabase
      .from('estoque')
      .upsert({ produto: 'jammer', quantidade: qtd }, { onConflict: 'produto' });

    if (error) return res.status(500).json({ erro: 'Erro ao atualizar estoque' });

    // Se estava zerado e agora tem estoque → notificar lista de espera
    let notificados = 0;
    if (eraZero && qtd > 0) {
      const enviados = await notificarWaitlist();
      notificados = enviados.length;
      // Remove da waitlist apenas quem recebeu o e-mail
      if (enviados.length) {
        await supabase.from('waitlist').delete().in('email', enviados);
      }
    }

    return res.status(200).json({ ok: true, quantidade: qtd, notificados });
  }

  // ── POST lançar código de rastreio ────────────────────
  if (req.method === 'POST' && action === 'rastreio') {
    const paymentId = sanitize(req.body?.payment_id || '', 30).replace(/\D/g, '');
    const codigo    = sanitize(req.body?.codigo     || '', 30).toUpperCase();

    if (!paymentId || !codigo) return res.status(422).json({ erro: 'Dados incompletos' });

    const { data: pedido, error: fetchErr } = await supabase
      .from('pedidos')
      .select('*')
      .eq('mp_payment_id', paymentId)
      .single();

    if (fetchErr || !pedido) return res.status(404).json({ erro: 'Pedido não encontrado' });

    await supabase
      .from('pedidos')
      .update({ rastreio: codigo, status: 'enviado', enviado_em: new Date().toISOString() })
      .eq('mp_payment_id', paymentId);

    const emailEnviado = await enviarEmailRastreio(pedido, codigo);

    return res.status(200).json({ ok: true, emailEnviado });
  }

  return res.status(404).json({ erro: 'Ação não encontrada' });
}

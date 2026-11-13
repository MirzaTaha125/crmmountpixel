import PDFDocument from 'pdfkit';
import Client from '../model/Client.js';
import Brand from '../model/Brand.js';
import PaymentHistory from '../model/PaymentHistory.js';
import Project from '../model/Project.js';
import HostingDomain from '../model/HostingDomain.js';
import ClientAsset from '../model/ClientAsset.js';
import Assignment from '../model/Assignment.js';
import Chat from '../model/Chat.js';
import Message from '../model/Message.js';
import {
  M, CONTENT, INK, INK_2, MUTED, RULE_SOFT, FONT, BOLD,
  masthead, section, field, label, rule, table, room, stampFooters,
  money, longDate, shortDate,
} from '../services/pdf/theme.js';

/**
 * The whole of one client as a document: who they are, what they have paid,
 * what is being built for them, what we renew on their behalf, and the
 * conversation.
 */
export async function generateClientPDF(req, res) {
  try {
    const { id: clientId } = req.params;
    const userId = req.user._id;

    // Staff only see the clients they are assigned to.
    if (req.user.Role !== 'Admin') {
      const assignment = await Assignment.findOne({ userId, clientId });
      if (!assignment) {
        return res.status(403).json({ message: 'Access denied to this client' });
      }
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ message: 'Client not found' });
    }

    const [paymentHistory, projects, hostingDomains, assets, assignments, chats] = await Promise.all([
      PaymentHistory.find({ clientId }).populate('userId', 'First_Name Last_Name').sort({ paymentDate: -1 }),
      Project.find({ clientId }).populate('userId', 'First_Name Last_Name').sort({ createdAt: -1 }),
      HostingDomain.find({ clientId }).sort({ startDate: -1 }),
      ClientAsset.find({ clientId }).sort({ createdAt: -1 }),
      Assignment.find({ clientId }).populate('userId', 'First_Name Last_Name Role'),
      Chat.find({ clientId }).sort({ updatedAt: -1 }),
    ]);

    let messages = [];
    if (chats.length > 0) {
      messages = await Message.find({ chatId: { $in: chats.map((c) => c._id) } })
        .sort({ createdAt: 1 })
        .populate('senderId', 'First_Name Last_Name')
        .populate('clientId', 'name');
    }

    // The brand gives the report its accent and its logo. Looked up by name,
    // because that is all the client record stores.
    const brandDoc = client.brand ? await Brand.findOne({ name: client.brand }).catch(() => null) : null;
    const accent = brandDoc?.mainColor || INK;

    const doc = new PDFDocument({
      size: 'A4',
      margin: M,
      bufferPages: true,
      info: {
        Title: `Client report — ${client.name}`,
        Author: 'MinuteSheet',
        Subject: 'Client report',
      },
    });

    const slug = String(client.clientId || client.name).replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="client-${slug}-${new Date().toISOString().slice(0, 10)}.pdf"`,
    );
    doc.pipe(res);

    // Pages after the first open with a quiet running head rather than the
    // full masthead — the reader already knows what they are holding.
    const runningHead = (d) => {
      d.font(FONT).fontSize(7.5).fillColor(MUTED)
        .text(`${client.name} — client report`, M, M - 16, { width: CONTENT, lineBreak: false });
      rule(d, M - 4, { color: RULE_SOFT });
      return M + 10;
    };

    let y = masthead(doc, {
      brandName: brandDoc?.name || 'MinuteSheet',
      brandLogo: brandDoc?.logo,
      docType: 'Client report',
      reference: client.name,
      dateLine: [client.clientId, longDate(new Date())].filter(Boolean).join(' · '),
      accent,
    });

    // ── The four figures worth knowing ──────────────────────────────────────
    const collected = paymentHistory
      .filter((p) => p.status === 'Completed' || p.status === 'Paid')
      .reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
    const outstanding = paymentHistory
      .filter((p) => p.status === 'Pending')
      .reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);

    const figures = [
      ['Collected', money(collected)],
      ['Outstanding', money(outstanding)],
      ['Open projects', String(projects.filter((pr) => pr.status !== 'All Done').length)],
      ['Messages', String(messages.length)],
    ];
    const quarter = CONTENT / 4;
    figures.forEach(([lbl, val], i) => {
      const x = M + quarter * i;
      label(doc, lbl, x, y, { width: quarter - 10 });
      doc.font(BOLD).fontSize(13).fillColor(INK).text(val, x, y + 12, { width: quarter - 10 });
    });
    y += 44;
    rule(doc, y - 10);

    // ── Who they are ────────────────────────────────────────────────────────
    y = section(doc, 'Client details', y, { accent });
    const details = [
      ['Client ID', client.clientId], ['Company', client.companyName],
      ['Email', client.email], ['Phone', client.phone],
      ['Brand', client.brand], ['Status', client.status || 'Active'],
    ];
    const third = CONTENT / 3;
    details.forEach(([lbl, val], i) => {
      field(doc, lbl, val, M + third * (i % 3), y + Math.floor(i / 3) * 38, third - 12);
    });
    y += Math.ceil(details.length / 3) * 38 + 8;

    if (client.address) {
      y = room(doc, y, 60, runningHead);
      field(doc, 'Address', client.address, M, y, CONTENT);
      y += 18 + doc.heightOfString(String(client.address), { width: CONTENT });
    }

    // ── Money ───────────────────────────────────────────────────────────────
    y = room(doc, y + 8, 110, runningHead);
    y = section(doc, 'Payment history', y, { accent });
    y = table(doc, {
      y,
      onNewPage: runningHead,
      empty: 'No payments recorded for this client.',
      rows: paymentHistory,
      columns: [
        { header: 'Date', width: 80, render: (r) => shortDate(r.paymentDate) },
        { header: 'Description', width: 170, render: (r) => r.description || r.invoiceNumber || '—' },
        { header: 'Method', width: 80, muted: true, render: (r) => r.paymentMethod || '—' },
        { header: 'Status', width: 70, muted: true, render: (r) => r.status || '—' },
        { header: 'Amount', width: 83, align: 'right', strong: true, render: (r) => money(r.amount, r.currency || 'USD') },
      ],
    });

    // ── Work ────────────────────────────────────────────────────────────────
    y = room(doc, y + 14, 110, runningHead);
    y = section(doc, 'Projects', y, { accent });
    y = table(doc, {
      y,
      onNewPage: runningHead,
      empty: 'No projects recorded for this client.',
      rows: projects,
      columns: [
        { header: 'Project', width: 200, render: (r) => r.name || 'Untitled project' },
        { header: 'Status', width: 110, muted: true, render: (r) => r.status || '—' },
        { header: 'Started', width: 90, muted: true, render: (r) => shortDate(r.createdAt) },
        { header: 'Budget', width: 83, align: 'right', strong: true, render: (r) => (r.budget ? money(r.budget) : '—') },
      ],
    });

    // ── What we renew for them ──────────────────────────────────────────────
    y = room(doc, y + 14, 110, runningHead);
    y = section(doc, 'Hosting & domains', y, { accent });
    y = table(doc, {
      y,
      onNewPage: runningHead,
      empty: 'Nothing is renewed for this client.',
      rows: hostingDomains,
      columns: [
        { header: 'Service', width: 190, render: (r) => r.name || '—' },
        { header: 'Type', width: 80, muted: true, render: (r) => r.type || '—' },
        { header: 'Started', width: 95, muted: true, render: (r) => shortDate(r.startDate) },
        { header: 'Renews', width: 118, align: 'right', render: (r) => shortDate(r.endDate) },
      ],
    });

    // ── Files ───────────────────────────────────────────────────────────────
    y = room(doc, y + 14, 110, runningHead);
    y = section(doc, 'Files shared', y, { accent });
    y = table(doc, {
      y,
      onNewPage: runningHead,
      empty: 'Nothing has been shared with this client.',
      rows: assets,
      columns: [
        { header: 'Name', width: 180, render: (r) => r.name || '—' },
        { header: 'Category', width: 110, muted: true, render: (r) => r.category || '—' },
        { header: 'Link', width: 193, muted: true, render: (r) => r.link || '—' },
      ],
    });

    // ── Who works on them ───────────────────────────────────────────────────
    if (assignments.length) {
      y = room(doc, y + 14, 90, runningHead);
      y = section(doc, 'Team', y, { accent });
      y = table(doc, {
        y,
        onNewPage: runningHead,
        rows: assignments,
        columns: [
          {
            header: 'Person',
            width: 240,
            render: (r) => `${r.userId?.First_Name || ''} ${r.userId?.Last_Name || ''}`.trim() || '—',
          },
          { header: 'Role', width: 243, align: 'right', muted: true, render: (r) => r.role || '—' },
        ],
      });
    }

    // ── The conversation ────────────────────────────────────────────────────
    //
    // A transcript, not chat bubbles. Bubbles on paper cost half the page
    // width and make a long thread tiring to read.
    if (messages.length) {
      y = room(doc, y + 14, 90, runningHead);
      y = section(doc, 'Messages', y, { accent });

      for (const msg of messages) {
        const fromClient = !msg.senderId;
        const who = fromClient
          ? (msg.clientId?.name || client.name || 'Client')
          : `${msg.senderId.First_Name || ''} ${msg.senderId.Last_Name || ''}`.trim() || 'Team';
        const body = String(msg.message || '').trim() || '—';

        doc.font(FONT).fontSize(9.5);
        const needed = doc.heightOfString(body, { width: CONTENT - 96 }) + 16;
        y = room(doc, y, needed, runningHead);

        doc.font(BOLD).fontSize(8).fillColor(fromClient ? accent : INK_2)
          .text(who, M, y, { width: 84, lineBreak: false });
        doc.font(FONT).fontSize(7).fillColor(MUTED)
          .text(shortDate(msg.createdAt), M, y + 11, { width: 84, lineBreak: false });
        doc.font(FONT).fontSize(9.5).fillColor(INK)
          .text(body, M + 96, y, { width: CONTENT - 96 });

        y += needed;
      }
    }

    stampFooters(doc, {
      left: `${client.name} — confidential`,
      note: 'Confidential — for internal use only. This is a computer-generated document.',
    });

    doc.end();
  } catch (error) {
    console.error('PDF Generation Error:', error);
    res.status(500).json({ message: 'Error generating PDF', error: error.message });
  }
}

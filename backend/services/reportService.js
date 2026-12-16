import fs from 'fs';
import PDFDocument from 'pdfkit';

function fontPath() {
  const candidates = [
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\calibri.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function ensureSpace(doc, needed) {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

function sectionTitle(doc, title) {
  ensureSpace(doc, 36);
  doc.moveDown(0.6);
  doc.fontSize(13).fillColor('#1e1b4b').text(title);
  doc.moveDown(0.3);
  doc.fontSize(11).fillColor('#1e293b');
}

function paragraph(doc, text) {
  doc.fontSize(11).fillColor('#1e293b').text(text || 'Not specified', { lineGap: 3 });
}

function bullets(doc, items) {
  const list = Array.isArray(items) && items.length ? items : ['None recorded.'];
  list.forEach((item) => {
    ensureSpace(doc, 24);
    doc.text(`•  ${item}`, { indent: 8, lineGap: 2 });
  });
}

const STATUS_DISPLAY = {
  backlog: 'Backlog',
  doing: 'Doing',
  review: 'Review',
  done: 'Done',
};

function displayStatus(status) {
  return STATUS_DISPLAY[String(status || '').toLowerCase()] || status || 'Backlog';
}

export function buildReportPdf(report, output) {
  const doc = new PDFDocument({ margin: 54, size: 'A4' });
  doc.pipe(output);

  const selectedFont = fontPath();
  if (selectedFont) doc.font(selectedFont);

  doc.fontSize(12).fillColor('#4f46e5').text('MEETMIND');
  doc.moveDown(0.3);
  doc.fontSize(22).fillColor('#0f172a').text(report.meeting.title);
  doc.moveDown(0.4);
  doc.fontSize(10).fillColor('#64748b').text(
    'This report includes AI-generated content. Review it before sharing. Missing details are shown as Not specified.',
  );
  doc.moveDown(0.8);
  doc.fontSize(11).fillColor('#1e293b');
  doc.text(`Meeting date: ${report.meeting.meetingDate}`);
  doc.text(`Participants: ${report.participants.length ? report.participants.join(', ') : 'Not specified'}`);
  doc.text(`Source: ${report.meeting.sourceType}`);

  sectionTitle(doc, 'Short summary');
  paragraph(doc, report.summary?.shortSummary || 'A summary has not been generated yet.');

  sectionTitle(doc, 'Detailed summary');
  paragraph(doc, report.summary?.detailedSummary || 'Not available.');

  sectionTitle(doc, 'Discussion points');
  bullets(doc, report.summary?.discussionPoints);

  sectionTitle(doc, 'Decisions');
  bullets(doc, report.summary?.decisions);

  sectionTitle(doc, 'Problems discussed');
  bullets(doc, report.summary?.problems);

  sectionTitle(doc, 'Future plans');
  bullets(doc, report.summary?.futurePlans);

  sectionTitle(doc, 'Key takeaways');
  bullets(doc, report.summary?.keyTakeaways);

  sectionTitle(doc, 'Action items');
  if (!report.actionItems.length) {
    paragraph(doc, 'No action items.');
  } else {
    report.actionItems.forEach((item, index) => {
      ensureSpace(doc, 48);
      doc.fontSize(11).fillColor('#0f172a').text(`${index + 1}. ${item.taskDescription}`);
      doc.fontSize(10).fillColor('#475569').text(
        `Assigned to: ${item.assignedTo}    Deadline: ${item.deadline}    Priority: ${item.priority}    Status: ${displayStatus(item.status)}`,
      );
      doc.moveDown(0.4);
    });
  }

  doc.end();
}

export function buildActionItemCsv(items) {
  const headers = ['Task', 'Assigned to', 'Deadline', 'Deadline date', 'Priority', 'Status', 'Meeting', 'Meeting date', 'AI generated'];
  const lines = [headers.join(',')];
  for (const item of items) {
    lines.push([
      item.taskDescription,
      item.assignedTo,
      item.deadline,
      item.deadlineDate || '',
      item.priority,
      displayStatus(item.status),
      item.meetingTitle || '',
      item.meetingDate || '',
      item.aiGenerated ? 'Yes' : 'No',
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\n')}`;
}

function csvCell(value) {
  const text = String(value ?? '');
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

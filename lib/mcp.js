'use strict';
// Minimal MCP server (Streamable HTTP, stateless JSON responses) so Claude can be
// added as a custom connector in claude.ai and manage the family board from any chat.
const { UserError, today } = require('./core');

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

const INSTRUCTIONS = `לוח המשפחה (משפחת קפלן) – אפליקציה על מסך קיר בבית שמציגה לכל ילד את המשימות של היום, ארנק כסף לכל ילד, והודעות קופצות.
חשוב: כשהמשתמש מדבר על "הלוח", "הלוח המשפחתי", "היומן המשפחתי", "האפליקציה", "הדשבורד", או על משימה/חוג/אירוע של אחד הילדים (אביתר, מכבי, יוגב, צורי, נילי) – הכוונה לאפליקציה הזו.
השתמש בכלים של המחבר הזה בלבד. אל תיצור ואל תעדכן אירועים ב-Google Calendar ואל תיצור יומן חדש, אלא אם המשתמש ביקש במפורש "ביומן גוגל".
כשהמשתמש מעביר הודעת וואטסאפ, טקסט חופשי או הקלטה:
1. קרא קודם ל-get_family_info כדי לדעת את התאריך של היום ואת שמות הילדים המדויקים.
2. חלץ: איזה ילד, מה המשימה (תיאור קצר בסגנון "חוג טניס", "זינוק בעליה", "ש.ב. אנגלית עמ' 8", "בר מצוה יהל במסעדת אסדר", "פויקה - להביא נקניקיות"), תאריך (YYYY-MM-DD) ושעה (HH:MM, או null אם אין).
   "מחר", "ביום שלישי" וכו' מחושבים לפי התאריך שקיבלת. משימה חוזרת ("כל שלישי עד סוף יוני") – פרוס לכל מופע כפריט נפרד באותה קריאה.
   תקן שגיאות תמלול בשמות. אם לא ברור לאיזה ילד – שאל לפני ההוספה.
3. קרא ל-add_tasks / add_wallet / add_message, ואז הצג למשתמש טבלה קצרה של מה שנוסף (שם, משימה, יום ותאריך, שעה).
ארנק: סכום חיובי = הילד קיבל כסף, שלילי = הוציא/שילם. "צורי קיבל 10 על שלישי" → amount 10, note "שלישי".
הודעה (add_message): "תקפיץ הודעה", "תכתוב בלוח", "תודיע לילדים" – הודעה קצרה שקופצת בגדול על המסך ואחר כך נשארת בפס עליון למספר שעות (ברירת מחדל 12), למשל "יוגב, אין היום ת\\"ת".
לשינוי או ביטול – list_tasks כדי למצוא את המזהה, ואז update_task או delete_tasks.`;

const childProp = { type: 'string', description: 'שם הילד בדיוק כפי שמופיע ב-get_family_info' };

const TOOLS = [
  {
    name: 'get_family_info',
    description: 'מחזיר את התאריך והשעה של היום (שעון ישראל), שמות הילדים המדויקים, ומשימות היום. לקרוא לפני כל הוספה.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_tasks',
    description: 'מוסיף משימות (חוגים, אירועים, שיעורי בית, תורים) של הילדים ללוח המשפחתי שעל מסך הבית. להשתמש בזה במקום Google Calendar לכל דבר של הילדים. למשימה חוזרת שלח פריט לכל מופע.',
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              child: childProp,
              text: { type: 'string', description: 'תיאור קצר של המשימה' },
              date: { type: ['string', 'null'], description: 'YYYY-MM-DD. null = מוצג כל יום עד שמסומן כבוצע' },
              time: { type: ['string', 'null'], description: 'HH:MM או null' },
            },
            required: ['child', 'text', 'date'],
          },
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'list_tasks',
    description: 'מחזיר משימות בטווח תאריכים (כולל מזהים), לבדיקה, עדכון או מחיקה.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD (ברירת מחדל: היום)' },
        to: { type: 'string', description: 'YYYY-MM-DD (ברירת מחדל: בעוד 14 יום)' },
        child: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'update_task',
    description: 'משנה משימה קיימת (שם, תיאור, תאריך, שעה, או סימון כבוצעה).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }, child: childProp, text: { type: 'string' },
        date: { type: ['string', 'null'] }, time: { type: ['string', 'null'] }, done: { type: 'boolean' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_tasks',
    description: 'מוחק משימות לפי מזהים (מ-list_tasks).',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
    annotations: { destructiveHint: true },
  },
  {
    name: 'add_wallet',
    description: 'מוסיף תנועות לארנק של ילד. סכום חיובי = קיבל, שלילי = הוציא.',
    inputSchema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: { child: childProp, amount: { type: 'number' }, note: { type: 'string', description: 'עבור מה' } },
            required: ['child', 'amount', 'note'],
          },
        },
      },
      required: ['entries'],
    },
  },
  {
    name: 'get_balances',
    description: 'מחזיר את היתרה בארנק של כל ילד ואת התנועות האחרונות.',
    inputSchema: { type: 'object', properties: { child: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_message',
    description: 'מקפיץ הודעה גדולה על מסך הלוח המשפחתי (למשל "יוגב, אין היום ת\"ת"), ואחר כך משאיר אותה בפס עליון למספר שעות.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' }, hours: { type: 'number', description: 'כמה שעות להציג (ברירת מחדל 12)' } },
      required: ['text'],
    },
  },
];

function israelNow() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  return parts;
}

function callTool(core, name, args = {}) {
  switch (name) {
    case 'get_family_info': {
      const d = today();
      const wd = WEEKDAYS[new Date(d + 'T12:00:00Z').getUTCDay()];
      return {
        today: d, weekday: `יום ${wd}`, time_now: israelNow(),
        children: core.childNames(),
        today_tasks: core.tasksForToday().map(t => ({ id: t.id, child: t.child, text: t.text, time: t.time })),
        active_messages: core.activeMessages().map(m => m.text),
      };
    }
    case 'add_tasks': {
      const rows = core.addTasks(args.tasks);
      return { added: rows.length, tasks: rows.map(t => ({ id: t.id, child: t.child, text: t.text, date: t.date, time: t.time })) };
    }
    case 'list_tasks': {
      const from = args.from || today();
      const to = args.to || new Date(Date.parse(from) + 14 * 864e5).toISOString().slice(0, 10);
      return { tasks: core.listTasks({ from, to, child: args.child }).map(t => ({ id: t.id, child: t.child, text: t.text, date: t.date, time: t.time, done: t.done })) };
    }
    case 'update_task': {
      const { id, ...patch } = args;
      return { updated: core.updateTask(id, patch) };
    }
    case 'delete_tasks':
      return { deleted: core.deleteTasks(args.ids || []) };
    case 'add_wallet': {
      const rows = core.addWallet(args.entries);
      return { added: rows.length, balances: core.balances() };
    }
    case 'get_balances':
      return { balances: core.balances(), recent: core.walletHistory(args.child, 15).map(w => ({ child: w.child, amount: w.amount, note: w.note, date: w.at.slice(0, 10) })) };
    case 'add_message':
      return { added: core.addMessage(args) };
    default:
      throw new UserError('כלי לא מוכר: ' + name);
  }
}

function handleRpc(core, msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid Request');
  if (isNotification) return null; // notifications/initialized etc.

  switch (method) {
    case 'initialize': {
      const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      return reply({
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'family-board', title: 'לוח משפחתי', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      try {
        const out = callTool(core, params?.name, params?.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out });
      } catch (e) {
        if (!(e instanceof UserError)) console.error('MCP tool error', e);
        return reply({ content: [{ type: 'text', text: 'שגיאה: ' + e.message }], isError: true });
      }
    }
    case 'resources/list': return reply({ resources: [] });
    case 'prompts/list': return reply({ prompts: [] });
    default: return fail(-32601, 'Method not found: ' + method);
  }
}

/** Handles a parsed POST body (single message or batch). Returns the response body or null (→ 202). */
function handleMcpBody(core, body) {
  if (Array.isArray(body)) {
    const out = body.map(m => handleRpc(core, m)).filter(Boolean);
    return out.length ? out : null;
  }
  return handleRpc(core, body);
}

module.exports = { handleMcpBody, TOOLS };

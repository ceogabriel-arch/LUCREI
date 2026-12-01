import ExcelJS from 'exceljs';

import { toBrWallClockDate } from './br-time';

export const STATUS_LABELS: Record<string, string> = {
  UNPAID: 'Aguardando pagamento',
  READY_TO_SHIP: 'Pronto pra envio',
  PROCESSED: 'Em processamento',
  SHIPPED: 'Enviado',
  COMPLETED: 'Concluído',
  IN_CANCEL: 'Cancelando',
  CANCELLED: 'Cancelado',
  TO_RETURN: 'Em devolução',
  // Status do Mercado Livre (minúsculo, vocabulário próprio) - "paid" é o
  // único que chega a entrar na tabela Order; os outros só aparecem em
  // pedido ainda pendente (ver product-pending-orders.ts).
  confirmed: 'Confirmado',
  payment_required: 'Aguardando pagamento',
  payment_in_process: 'Pagamento em análise',
  partially_paid: 'Pago parcialmente',
  paid: 'Pago',
  cancelled: 'Cancelado',
  invalid: 'Inválido',
  // Status do TikTok Shop (MAIÚSCULO como a Shopee, mas vocabulário próprio -
  // UNPAID/COMPLETED/CANCELLED já estão acima com o mesmo sentido).
  ON_HOLD: 'Em análise',
  AWAITING_SHIPMENT: 'Aguardando envio',
  PARTIALLY_SHIPPING: 'Envio parcial',
  AWAITING_COLLECTION: 'Aguardando coleta',
  IN_TRANSIT: 'Em trânsito',
  DELIVERED: 'Entregue',
};

// Excel/Sheets em PT-BR esperam vírgula decimal - ponto quebraria a leitura
// como número numa planilha com locale PT-BR.
export function csvNumber(n: number) {
  return n.toFixed(2).replace('.', ',');
}

// Só precisa escapar se o campo tiver o delimitador, aspas ou quebra de
// linha - produto poderia ter ";" ou quebra de linha no nome.
//
// Texto começando com = + - @ (ou tab/CR) o Excel interpreta como fórmula
// ao abrir o CSV - nome de produto vem do marketplace, então um nome tipo
// =HYPERLINK(...) virava fórmula ativa na planilha do lojista ("CSV
// injection"). Prefixo ' força o Excel a tratar como texto.
export function csvField(rawValue: string) {
  const value = /^[=+\-@\t\r]/.test(rawValue) ? `'${rawValue}` : rawValue;
  if (/[;"\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

// Mesmas colunas da planilha pros dois formatos - CSV formata número/data
// como texto (vírgula decimal, dd/mm/aaaa) pra abrir certo num locale PT-BR,
// enquanto o .xlsx guarda os valores nativos (Date/number) pra abrir já
// filtrável/somável no Excel sem precisar converter nada.
export async function buildOrdersXlsx(header: string[], rows: (string | number | Date | null)[][], sheetName: string) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.addRow(header);
  sheet.getRow(1).font = { bold: true };
  // ExcelJS grava a data pelos componentes UTC - converte pro "relógio de
  // parede" de Brasília antes, senão pedido das 22h BRT saía no dia seguinte.
  for (const row of rows) sheet.addRow(row.map((cell) => (cell instanceof Date ? toBrWallClockDate(cell) : cell)));

  const dateColIndex = header.indexOf('Data do pedido') + 1;
  if (dateColIndex > 0) sheet.getColumn(dateColIndex).numFmt = 'dd/mm/yyyy';
  header.forEach((label, index) => {
    if (label.includes('(R$)')) sheet.getColumn(index + 1).numFmt = '#,##0.00';
  });
  sheet.columns.forEach((col) => {
    col.width = 18;
  });

  return workbook.xlsx.writeBuffer();
}

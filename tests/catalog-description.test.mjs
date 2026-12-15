import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogDescription} from '../catalog-description.mjs';

test('converte entidades latinas, sinais e códigos numéricos sem perder a caixa', () => {
  const encoded = '&Atilde; &atilde; &Ccedil; &ccedil; &Iacute; &iacute; &ndash; &amp; &rsquo; &#233; &#xE1;';
  assert.equal(catalogDescription(encoded), 'Ã ã Ç ç Í í – & ’ é á');
  assert.equal(catalogDescription('M&amp;uacute;sica&nbsp;ao vivo'), 'Música ao vivo');
  assert.equal(catalogDescription(null), '');
  assert.equal(catalogDescription('x'.repeat(3500)).length, 3200);
});

test('recupera quebras de linha de listas de equipe e equipamentos', () => {
  const source = 'EQUIPE COMPOSTA POR 4 INTEGRANTES:1 Produtor2 M&uacute;sicos1 MotoristaVan.A dura&ccedil;&atilde;o do show &eacute; de 60 minutos- Necess&aacute;rio som.';
  const result = catalogDescription(source);
  assert.equal(result, 'EQUIPE COMPOSTA POR 4 INTEGRANTES:\n1 Produtor\n2 Músicos\n1 Motorista\nVan.\nA duração do show é de 60 minutos\n- Necessário som.');
  assert.equal(catalogDescription(result), result);
  assert.equal(catalogDescription('EQUIPE TÉCNICA ÁUDIO1 - Técnico1 - Auxiliar de ÁudioSONORIZAÇÃO01 - Microfone'),
    'EQUIPE TÉCNICA ÁUDIO\n1 - Técnico\n1 - Auxiliar de Áudio\nSONORIZAÇÃO\n01 - Microfone');
});

test('mantém números de modelos, horários, dimensões e preços comerciais', () => {
  const source = 'R$ 70,00 às 17:30. Sinal de 50% ou R$ 10.000,00. Painel de 4x3 ou 3x2 com 2 QSC K12 e SM58.';
  assert.equal(catalogDescription(source), source);
  assert.equal(catalogDescription('Kit A&B com 1 < 2 e 3 > 2'), 'Kit A&B com 1 < 2 e 3 > 2');
});

test('retira marcação, comentários e blocos ocultos do texto de catálogo', () => {
  const input = '&lt;p&gt;M&uacute;sica&lt;br&gt;ao vivo&lt;/p&gt;<!--nota--><script>custo</script>'
    + '<style>oculto</style><span hidden>custo</span><em style="display:none">interno</em>'
    + '<span aria-hidden="true">reservado</span><p>1 pessoa</p>';
  assert.equal(catalogDescription(input), 'Música\nao vivo\n1 pessoa');
});

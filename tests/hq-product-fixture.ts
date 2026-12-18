export const hqUrl = (sku: string) => 'https://www.hqonline.com/product-detail/test-part-' + sku;

export const hqApi = 'https://www.hqonline.com/api/goods/';
export const hqSearch = hqApi + 'products/search';
export const hqList = hqApi + 'products/list';
export const hqTree = hqApi + 'hqEcsDgkCategoryIndex/getList';

export function shopRow(goodsName = 'LM358', brandName = 'MSKSEMI', goodsId = 42) {
  return {
    goodsId,
    goodsName,
    brandName,
    goodsNo: 'IC' + goodsId,
    encap: 'SOP-8',
    spotNumber: 8,
    url: hqUrl(String(goodsId)),
    price: [{ goodsId: String(goodsId), purchases: 1, unitPrice: 0.25 }],
  };
}

export function shopPage(records: unknown[], total = records.length, current = 1) {
  return Response.json({ retCode: 200, result: { records, total, current, size: 50 } });
}

export function shopCategories() {
  return Response.json({
    retCode: 200,
    result: [
      {
        firstIndexItemList: [
          {
            catId: 1737,
            itemName: 'Amplifiers',
            secondIndexItemList: [
              { catId: 1805, itemName: 'Zero Drift Amplifiers', secondIndexItemList: [] },
              { catId: 1805, itemName: 'Zero Drift Amplifiers', secondIndexItemList: [] },
            ],
          },
        ],
      },
    ],
  });
}

export function hqProduct(url: string, mpn: string, maker: string) {
  return new Response(
    `<link rel="canonical" href="${url}"><ul class="info-content">
      <li><span class="info-item-label font-bold">Mfr Part #</span><span class="info-item-content">${mpn}</span></li>
      <li><span class="info-item-label font-bold">Manufacturer</span><span class="info-item-content">${maker}</span></li>
    </ul>`,
    { headers: { 'Content-Type': 'text/html' } },
  );
}

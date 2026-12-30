const menu = [
	{ name: 'Soup', price: 6 },
	{ name: 'Bread', price: 3 },
];

function show(items) {
	for (const item of items) {
		console.log(`${item.name}	${item.price}`);
	}
}

show(menu);

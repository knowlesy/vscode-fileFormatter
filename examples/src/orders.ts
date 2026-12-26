interface Order {
  id: number;   
  item: string;
  price: number;  
}




const orders: Order[] = [
  { id: 1, item: 'Lamp', price: 24 },   
  { id: 2, item: 'Chair', price: 80 },



];


// The spaces and blank lines in this receipt are part of what gets printed.
export function receipt(order: Order): string {
  return `
  Order ${order.id}  



  ${order.item}   ${order.price}  
`;
}



export const total = orders.reduce((sum, o) => sum + o.price, 0);   



import type {MenuBlock, MenuInline, MenuListItem} from "../../../types";

// Renders a menu parsed by the backend (menu_blocks) with React elements, no HTML strings
export default function MenuView({blocks}: {blocks: MenuBlock[]}) {
  return (
    <div className="flex flex-col gap-3 text-sm text-[#23404d]">
      {blocks.map((block, i) =>
        block.type === "paragraph" ? (
          <p key={i}>
            <Inlines items={block.content} />
          </p>
        ) : (
          <List key={i} items={block.items} />
        ),
      )}
    </div>
  );
}

function List({items}: {items: MenuListItem[]}) {
  return (
    <ul className="list-disc pl-5">
      {items.map((item, i) => (
        <li key={i}>
          <Inlines items={item.content} />
          {item.children.length > 0 && <List items={item.children} />}
        </li>
      ))}
    </ul>
  );
}

function Inlines({items}: {items: MenuInline[]}) {
  return (
    <>
      {items.map((item, i) => {
        switch (item.type) {
          case "text":
            return <span key={i}>{item.text}</span>;
          case "line_break":
            return <br key={i} />;
          case "bold":
            return (
              <strong key={i}>
                <Inlines items={item.content} />
              </strong>
            );
          case "italic":
            return (
              <em key={i}>
                <Inlines items={item.content} />
              </em>
            );
        }
      })}
    </>
  );
}

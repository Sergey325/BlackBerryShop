// Browser translators (Chrome/Google Translate) replace text nodes with their own <font> elements.
// React later tries to remove or insert relative to the original node and throws
// "NotFoundError: Failed to execute 'removeChild' on 'Node'", which crashes the page into app/error.
// Ignore these impossible DOM operations instead. See https://github.com/facebook/react/issues/11538
if (typeof Node === "function") {
    const originalRemoveChild = Node.prototype.removeChild;
    Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
        if (child.parentNode !== this) return child;
        return originalRemoveChild.call(this, child) as T;
    };

    const originalInsertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function <T extends Node>(this: Node, newNode: T, referenceNode: Node | null): T {
        if (referenceNode && referenceNode.parentNode !== this) return newNode;
        return originalInsertBefore.call(this, newNode, referenceNode) as T;
    };
}
